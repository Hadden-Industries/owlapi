import { jest } from "@jest/globals";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { readRun, recoverRuns } from "./records.mjs";

// Exercise the lock and one-use grant with a native observation fixture.
// No real Job, repository checkout, installed dependency or external service.
const windows = process.platform === "win32" ? test : test.skip;
const job = await import("../owlapi-reference/comparison-job.mjs");
let fault, root, graph, run;
jest.unstable_mockModule("./process-qos.mjs", () => ({
  observeProcessQos: () => "power-throttling-control/state=0/0",
}));
const comparison =
  await import("../owlapi-reference/comparison-performance.mjs");
const sampler = jest.fn();
jest.unstable_mockModule(
  "../owlapi-reference/comparison-performance.mjs",
  () => ({ ...comparison, measureComparisonWorker: sampler }),
);
const subjects = await import("./subject.mjs");
function signed({ commit }, scratch) {
  const consumerDirectory = join(scratch, "consumer");
  const packageDirectory = join(consumerDirectory, "node_modules/owlapi");
  mkdirSync(packageDirectory, { recursive: true });
  const installed = sha256("source-installed");
  return {
    consumerDirectory,
    packageDirectory,
    installed,
    verify: () => installed,
    identity: {
      name: "@hadden-industries/owlapi",
      version: "0.1.0-rc.3",
      source: "signed-source",
      commit,
      tree: "b".repeat(40),
      sourceSha256: sha256("source"),
      sourceNode: "22.10.0",
      node: process.versions.node,
      packageLockSha256: sha256("lock"),
      developmentPinsSha256: sha256("dev"),
      patches: [],
      dependencies: [],
      installed,
    },
  };
}
jest.unstable_mockModule("./subject.mjs", () => ({
  ...subjects,
  signedSourceCoordinate: (commit) => ({ commit }),
  admitSignedSource: signed,
  reopenSignedSource: signed,
  admitWebVowlInstallation: (web) => {
    expect(web).toBe(graph.consumerDirectory);
    return graph;
  },
}));
jest.unstable_mockModule("../owlapi-reference/comparison-job.mjs", () => ({
  ...job,
  async runWindowsComparisonJob(payload, environment) {
    const { runInstalledSchedule } = await import("./runner.mjs");
    const { measurementHostPath, nodeHeapMiB, memoryBudgetMiB } = environment;
    expect([nodeHeapMiB, memoryBudgetMiB]).toEqual([2048, 4096]);
    const admission = {
      schemaVersion: 1,
      kind: "admission",
      status: "admitted",
      budgetMiB: 4096,
      reserveBytes: 2 ** 31,
      availableRamBytes: 2 ** 33,
      commitHeadroomBytes: 2 ** 33,
      processor: {
        appliedMask: "0x1",
        coreClasses: [{ mask: "0x1", efficiencyClass: 1 }],
        classification: "performance-only",
        availableLogicalProcessors: 1,
        totalLogicalProcessors: 1,
      },
    };
    writeFileSync(
      measurementHostPath,
      [{ schemaVersion: 1, kind: "start", intervalMs: 1000 }, admission]
        .map((x) => JSON.stringify(x) + "\n")
        .join(""),
    );
    const { grant, ...request } = JSON.parse(JSON.stringify(payload));
    run = request.run;
    let prepared;
    await runInstalledSchedule(request, environment, grant, (result) => {
      prepared = JSON.parse(JSON.stringify(result));
    });
    if (fault === "substitution")
      writeFileSync(join(root, run + ".profile", "report.json"), "{}");
    if (fault === "binding")
      writeFileSync(join(root, run + ".profile", "report.json.binding"), "{}");
    if (fault === "interrupt") throw Error("Controller interrupted");
    return prepared;
  },
}));
const { measureProfile } = await import("./cli.mjs");
const { reopenProfile } = await import("./profile-owner.mjs");

function fixture(web) {
  const files = new Map();
  function add(name, source) {
    const path = join(web, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
    files.set(name, sha256(source));
  }
  const dependency = {
    name: "@hadden-industries/owlapi",
    version: "0.1.0-rc.3",
    integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
  };
  const lock = { packages: { "node_modules/owlapi": dependency } };
  add("package-lock.json", JSON.stringify(lock));
  add("package.json", '{"type":"module"}');
  add(
    "src/app/js/ui/ontologySuggestions.js",
    'export const ontologySuggestions=[{id:"fixture",url:"https://owlapi.example.test/comparison/cgmes.rdf"}]',
  );
  add(
    "src/app/js/controller/canonicalVowlWorkerOperations.js",
    "export async function runCanonicalVowlOperation({bytes}) { return {inspection:{occurrences:[bytes.length]}} }",
  );
  const installed = sha256("installed");
  return {
    consumerDirectory: web,
    installed,
    verify: () => installed,
    lockSha256: files.get("package-lock.json"),
    sources: {
      web,
      files,
      lock,
      contract: sha256("contract"),
      commit: "a".repeat(40),
      tree: "b".repeat(40),
    },
    files: [["node_modules/owlapi/package.json", sha256("manifest")]],
    runtimeEdges: [
      { from: "packages/vowl", name: "owlapi", to: "node_modules/owlapi" },
    ],
  };
}

beforeEach(() => {
  // Keep plain JSON requests in the Jest realm for strict prototype comparisons.
  jest
    .spyOn(globalThis, "structuredClone")
    .mockImplementation((value) => JSON.parse(JSON.stringify(value)));
  root = mkdtempSync(join(tmpdir(), "owlapi-joined-"));
  graph = fixture(join(root, "app"));
  fault = run = undefined;
  jest.replaceProperty(process, "env", {
    ...process.env,
    OWLAPI_COMPARISON_JOB_MIB: "4096",
    OWLAPI_COMPARISON_NODE_HEAP_MIB: "2048",
    NODE_OPTIONS: "--max-old-space-size=2048",
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});
function execute(menuId = "fixture") {
  return measureProfile(
    {
      method: "webvowl-open",
      runCount: 4,
      source: "webvowl-installed",
      fixture: "cgmes-range-less",
      cache: join(root, "cache"),
      web: graph.consumerDirectory,
      menuId,
      canonical: false,
    },
    root,
    join(root, "host.sqlite"),
  );
}

windows(
  "guarded worker reaches private trace replay via one consumed Job grant",
  async () => {
    const path = await execute();
    const record = await readRun(path);
    const [worker] = record.workers;
    expect(worker.status).toBe("completed");
    expect(worker.phases[0].samples.map((row) => row.occurrences)).toEqual([
      1, 1, 1, 1,
    ]);
    expect(worker.binding).toMatchObject({
      run,
      installed: graph.installed,
      nodeHeapMiB: 2048,
      gc: false,
      node: process.version,
    });
    await reopenProfile(root, record);
    expect(readFileSync(path, "utf8")).not.toContain("application.json");
  },
);
windows.each(["substitution", "binding", "interrupt", "chooser", "guard"])(
  "withhold publication on %s",
  async (mode) => {
    fault = mode;
    if (mode === "guard")
      graph.sources.files.delete("src/app/js/ui/ontologySuggestions.js");
    await expect(
      execute(mode === "chooser" ? "missing" : "fixture"),
    ).rejects.toThrow(
      mode === "interrupt"
        ? /Controller interrupted/u
        : ["substitution", "binding"].includes(mode)
          ? /Application receipt mismatch/u
          : mode === "guard"
            ? /outside the pinned runtime graph/u
            : /resolution signal/u,
    );
    expect(readdirSync(root)).toContain(run + ".partial.jsonl");
    expect(readdirSync(root)).not.toContain(run + ".jsonl");
    if (mode === "interrupt") {
      const [path] = await recoverRuns(root);
      const record = await readRun(path);
      expect(record.end.state).toBe("interrupted");
      await reopenProfile(root, record);
    }
  },
);

windows(
  "instrumented and witness V8 commands bind distinct fresh requests to the same admitted trial",
  async () => {
    const launches = [];
    sampler.mockImplementation((command, ids, mode, timeout) => {
      const { args, options } = command;
      expect(command.file).toBe(process.execPath);
      expect(args.slice(0, 4)).toEqual([
        "--import",
        new URL("../owlapi-reference/profiling/js-stages.mjs", import.meta.url)
          .href,
        "--max-old-space-size=2048",
        expect.stringMatching(/run-comparison-js.mjs$/u),
      ]);
      expect(options.env.NODE_OPTIONS).toBeUndefined();
      const settings = JSON.parse(options.env.OWLAPI_LOAD_PROFILE);
      const request = JSON.parse(readFileSync(args[4], "utf8"));
      const control = launches.length === 1;
      const sampleId = control ? "profile-control" : "profile";
      expect([mode, timeout]).toEqual(["warm", 126000]);
      expect(ids.sampleId).toBe(sampleId);
      expect(request).toMatchObject({
        caseId: ids.caseId,
        executionId: ids.executionId,
        sourceTransport: "stream",
        behaviorProfileId: "normative-v1",
        performance: { sampleId, warmups: 2, repetitions: 1, loadOnly: true },
      });
      expect(Boolean(settings.witnessOnly)).toBe(control);
      const stages = {
        moduleIdentity: {
          publicManager: true,
          parserHooks: "matched-actual-execution",
        },
        countersUnavailable: [],
        totalSamples: 1,
        excludedInspector: 0,
        families: { idle: 1 },
        self: {},
        inclusive: {},
        iterations: [
          {
            totalMs: 0.01,
            gcOverlapMs: 0,
            rootTransport: "stream",
            rssBytesAtLoadEnd: 123,
            cpuMicros: { user: 1, system: 2 },
            phaseMs: { load: 0.01 },
            phaseCalls: { load: 1 },
            documentMs: {},
            stages: [{ phase: "load", offsetMs: 0, durationMs: 0.01 }],
          },
        ],
      };
      writeFileSync(
        settings.output,
        JSON.stringify({
          ...(!control && stages),
          closureSha256: [sha256("closure")],
        }) + "\n",
        { flag: "wx" },
      );
      launches.push({ ids, requestPath: args[4] });
      return {
        status: "completed",
        networkAttempts: 0,
        wallNanos: [10000],
        axioms: 1,
        witness: { axioms: 1 },
        sourceTransport: "stream",
      };
    });
    const path = await measureProfile(
      {
        method: "v8-stages",
        source: "signed-source",
        commit: "a".repeat(40),
        runCount: 1,
        profile: "normative-v1",
        fixture: "cgmes-range-less",
        cache: join(root, "cache"),
      },
      root,
      join(root, "host.sqlite"),
    );
    const record = await readRun(path);
    const [worker] = record.workers;
    expect(worker.status).toBe("completed");
    expect(launches).toHaveLength(2);
    expect(launches[0].requestPath).not.toEqual(launches[1].requestPath);
    for (const { ids } of launches)
      expect(ids).toMatchObject({
        caseId: worker.binding.program,
        executionId: comparisonIdentity(worker.binding),
      });
    await reopenProfile(root, record);
  },
);
