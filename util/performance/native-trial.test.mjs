import { jest } from "@jest/globals";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withComparisonController } from "../../scripts/comparison-host-lock.mjs";
import * as java from "../../scripts/java-toolchain.mjs";
import * as pinned from "../owlapi-reference/comparison-fixtures.mjs";

import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  jdk,
  javaVmName,
  completeJvm,
} from "../../test/comparison-jvm-fixture.mjs";
let directory;
let badPin;
let documentFault;
const verified = [];
jest.unstable_mockModule("../../scripts/java-toolchain.mjs", () => ({
  ...java,
  javaProcessEnvironment: () => ({ PATH: "clean" }),
  observeSelectedJavaJdk: () => ({
    javaPath: "selected-java",
    identity: jdk,
    javaVmName,
  }),
}));
jest.unstable_mockModule("../owlapi-reference/comparison-fixtures.mjs", () => ({
  ...pinned,
  resolveComparisonFixture: async (entry, { cacheDirectory }, prepare) => {
    expect(prepare).toBe(true);
    expect(cacheDirectory).toBe(directory);
    const path = join(directory, entry.sha256);
    if (documentFault === "corrupt")
      await writeFile(path, Buffer.alloc(entry.byteLength));
    return path;
  },
  verifyPinnedFile: async (path, pin) => {
    verified.push(path);
    if (documentFault && path === join(directory, pin.sha256))
      return pinned.verifyPinnedFile(path, pin);
    return path !== badPin;
  },
}));
const performanceModule =
  await import("../owlapi-reference/comparison-performance.mjs");
const measure = jest.fn();
jest.unstable_mockModule(
  "../owlapi-reference/comparison-performance.mjs",
  () => ({ ...performanceModule, measureComparisonWorker: measure }),
);
const oracleModule = await import("../owlapi-reference/comparison-oracle.mjs");
const admit = jest.fn(oracleModule.admitBenchmarkReference);
jest.unstable_mockModule("../owlapi-reference/comparison-oracle.mjs", () => ({
  ...oracleModule,
  admitBenchmarkReference: admit,
}));
const { prepareNativeLoad } = await import("./native-load.mjs");
const { oracleVersion, ontologyRequestBytes } =
  await import("../owlapi-reference/comparison-oracle.mjs");
const job = await import("../owlapi-reference/comparison-job.mjs");
const dispatch = jest.fn();
jest.unstable_mockModule("../owlapi-reference/comparison-job.mjs", () => ({
  ...job,
  runWindowsComparisonJob: dispatch,
}));
const { performanceCommand } = await import("./cli.mjs");
const { planNativeTrial } = await import("./native-trial.mjs");
const { newRunId, readRun } = await import("./records.mjs");
const { runInstalledProtocol, runVerifiedController } =
  await import("./runner.mjs");

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "owlapi-native-"));
  badPin = undefined;
  documentFault = undefined;
  verified.length = 0;
  dispatch.mockReset();
  admit.mockReset().mockImplementation(oracleModule.admitBenchmarkReference);
});
afterEach(async () => {
  jest.restoreAllMocks();
  if (directory) await rm(directory, { recursive: true, force: true });
});

function values() {
  return {
    source: "java-release",
    test: "ontology.load",
    fixture: ["goodrelations"],
    rounds: "2",
    "java-home": directory,
    "maven-directory": directory,
  };
}

function command(...extra) {
  const args = ["measure", "--directory", directory, "--cache", directory];
  for (const [key, value] of Object.entries(values()))
    args.push("--" + key, String(value));
  return performanceCommand(
    [...args, ...extra],
    join(directory, "lock.sqlite"),
  );
}

test("native capacity reserves replacements, activity and recovery before launch", async () => {
  const fixture = [
    "foaf",
    "goodrelations",
    "muto",
    "obo-ado",
    "obo-agro",
    "obo-aism",
    "obo-aro",
    "obo-bto",
    "obo-cdno",
    "obo-chmo",
  ];
  admit.mockRejectedValue(Error("Premature Java admission"));
  const options = { ...values(), fixture, rounds: "30" };
  const refused = /Run exceeds size limit/u;
  // At 30 rounds even the workers alone need 320 * (3072 + 256) bytes.
  // At 27 the workers fit, but the activity polls and outcomes do not.
  for (const rounds of ["30", "27"])
    await expect(
      planNativeTrial({ ...options, rounds }, directory, directory),
    ).rejects.toThrow(refused);
  expect(verified).toEqual([]);
  expect(dispatch).not.toHaveBeenCalled();
  const partial = join(directory, newRunId() + ".partial.jsonl");
  await writeFile(partial, "pending");
  const args = Object.entries(options).flatMap(([key, value]) =>
    [value].flat().flatMap((item) => ["--" + key, item]),
  );
  await expect(
    performanceCommand(
      ["measure", "--dry-run", "--directory", directory, ...args],
      join(directory, "lock.sqlite"),
    ),
  ).rejects.toThrow(refused);
  expect(await readFile(partial, "utf8")).toBe("pending");
  const { preflightNativeTrial } = await import("./native-trial.mjs");
  const result = await preflightNativeTrial({ ...options, rounds: "26" });
  expect(result.cases).toHaveLength(10);
  expect(admit).not.toHaveBeenCalled();
}, 60_000);

test("dry-run admits the ordered release without exposing private coordinates", async () => {
  for (const option of ["profile", "parsing-mode", "version", "archive"])
    await expect(command("--dry-run", "--" + option, "other")).rejects.toThrow(
      /Java option/u,
    );
  await expect(command("--dry-run", "--like", "other")).rejects.toThrow(
    /--like requires/u,
  );
  const result = await command("--dry-run");
  expect(dispatch).not.toHaveBeenCalled();
  expect(result.plan).toMatchObject({
    engine: "java",
    mode: "standalone",
    protocol: "ontology-load/1",
    jvmProof: 1,
    packages: [{ source: "java-release", jars: 64 }],
  });
  expect(result.cases).toHaveLength(1);
  expect(result.cases[0]).not.toHaveProperty("profile");
  expect(JSON.stringify(result)).not.toContain(
    JSON.stringify(directory).slice(1, -1),
  );
}, 60_000);

async function trial(rounds = "1", metric = "both") {
  const scratch = join(directory, "trial");
  await mkdir(scratch);
  const { plan, cases, requests, subject } = await planNativeTrial(
    { ...values(), rounds, metric },
    scratch,
    directory,
  );
  const request = {
    plan,
    cases,
    requests,
    scratch,
    directory,
    run: newRunId(),
  };
  const host = nativeHost();
  return {
    request,
    host,
    execute: (prepare) =>
      runVerifiedController(request, subject, () =>
        runInstalledProtocol(request, host, prepare),
      ),
  };
}

function nativeHost() {
  return {
    environment: {
      platform: "win32",
      release: "11",
      arch: "x64",
      cpu: "CPU",
      runtime: process.version,
      heapMiB: 2048,
      jobMiB: 4096,
      affinity: "all",
      power: "balanced",
      qos: "power-throttling-control/state=0/0",
      compileCache: false,
      clock: "source-through-load",
      sampler: "peak-working-set",
    },
    outside: () => null,
  };
}

test("native admission requires observed QoS and the standard controller budget before compilation", async () => {
  const { host, request } = await trial();
  const compile = jest.fn();
  for (const [change, error] of [
    [{ qos: null }, /QoS/u],
    [{ jobMiB: 2048 }, /Job budget/u],
    [{ heapMiB: 1408 }, /controller heap/u],
  ]) {
    const changed = {
      ...host,
      environment: { ...host.environment, ...change },
    };
    await expect(
      runInstalledProtocol(request, changed, compile),
    ).rejects.toThrow(error);
  }
  expect(compile).not.toHaveBeenCalled();
}, 60_000);

test("controller refuses drift before compilation", async () => {
  const { request, execute } = await trial();
  const prepare = jest.fn();
  const jar = verified.find((path) => path.endsWith(".jar"));
  expect(jar).toBeDefined();
  badPin = jar;
  await expect(execute(prepare)).rejects.toThrow();
  badPin = undefined;
  request.requests[0].definition.control = { axioms: 0 };
  await expect(execute(prepare)).rejects.toThrow();
  expect(prepare).not.toHaveBeenCalled();
}, 60_000);

test("Java source refusals exclude acquisition setup and post-load evidence", async () => {
  // Check the producer too. A synthetic Java result alone cannot detect an
  // accidentally widened catch that labels failed model construction as load.
  const source = await readFile(
    new URL(
      "../owlapi-reference/RunOntologyComparisonCase.java",
      import.meta.url,
    ),
    "utf8",
  );
  const boundary = source.slice(
    source.indexOf("OWLOntology expected;"),
    source.indexOf('if (request.has("originalRdfXml"))'),
  );
  const [attempt, handler] = boundary.split("} catch (Exception failure) {");
  expect(attempt).toContain("manager.loadOntologyFromOntologyDocument(");
  expect(attempt).not.toMatch(/openRoot|summarize|nativeMembers|failurePhase/u);
  const [failed, loaded] = handler.split("return result;");
  expect(failed).toContain("failure(acquisition.failurePhase, failure)");
  expect(failed).toContain("sourceLoadFailure(failure)");
  expect(failed).toContain("publishLoadStage(");
  expect(loaded).toContain("acquisition.failurePhase != null");
  expect(loaded).toContain("summarize(manager, expected)");
  expect(loaded).toContain("nativeMembers(manager, expected, true)");
  expect(loaded).toContain("publishLoadStage(");
});

test.each([
  ["UnparsableOntologyException", false, "load"],
  ["UnloadableImportException", false, "load"],
  ["UnparsableOntologyException", true, "load"],
  ["UnparsableOntologyException", false, "root-acquisition"],
  ["UnloadableImportException", false, "import-acquisition"],
])(
  "native precheck distinguishes %s (contradiction %s, phase %s)",
  async (category, contradictory, phase) => {
    const { precheckNativeLoad } = await import("./native-load.mjs");

    const { readNativeComparisonResult, sha256 } =
      await import("../owlapi-reference/comparison-evidence.mjs");
    const { execute } = await trial();
    const prepare = jest.fn();
    const importRequests =
      category === "UnloadableImportException" ? { "urn:missing": null } : {};
    const oracle = {
      identity: { version: oracleVersion, lockSha256: "1".repeat(64) },
      async run(
        { caseId, executionId, document: { documentIRI, syntax } },
        folder,
      ) {
        const ids = { schemaVersion: 1, caseId, executionId };
        const bytes = Buffer.from(
          JSON.stringify({
            ...ids,
            oracleVersion,
            networkAttempts: 0,
            importRequests,
            javaLoad: {
              status: "failed",
              phase,
              category,
              message: "private",
            },
            structure: { status: "blocked", reason: "Java source load failed" },
            ...(contradictory && { nativeMembers: [] }),
            effectiveSettings: {
              documentIRI,
              syntax,
              format: "RDFXMLDocumentFormat",
              strict: false,
              loadAnnotationAxioms: true,
              missingImports: "THROW_EXCEPTION",
            },
            xmlSettings: {
              "jdk.xml.entityExpansionLimit": null,
              "jdk.xml.totalEntitySizeLimit": null,
              "jdk.xml.maxGeneralEntitySizeLimit": null,
              "jdk.xml.maxParameterEntitySizeLimit": null,
              "javax.xml.accessExternalDTD": "",
              "javax.xml.accessExternalSchema": "",
            },
          }),
        );
        const resultPath = join(folder, "oracle.json");
        await writeFile(resultPath, bytes);
        return readNativeComparisonResult({
          caseId,
          executionId,
          resultPath,
          exitCode: 1,
          maxResultBytes: 4096,
          stdout: JSON.stringify({
            ...ids,
            stage: "native-comparison",
            byteLength: bytes.length,
            sha256: sha256(bytes),
          }),
        });
      },
    };
    const result = await readRun(
      await execute(() => ({
        precheck: (payload) => precheckNativeLoad({ ...payload, java: oracle }),
        prepare,
      })),
    );
    expect(prepare).not.toHaveBeenCalled();
    expect(result.workers).toEqual([]);
    expect(result.outcomes).toMatchObject([
      contradictory || phase !== "load"
        ? { status: "mismatch", reason: "verification" }
        : {
            status: "refused",
            refusal: {
              category,
              phase: "load",
              requests: comparisonIdentity(importRequests),
            },
          },
    ]);
    expect(result.outcomes[0]).not.toHaveProperty("outcome");
    expect(JSON.stringify(result.outcomes)).not.toContain("private");
  },
  60_000,
);

test("failed native precheck excludes the case from every timed round", async () => {
  const { execute } = await trial();
  const prepare = jest.fn();
  const compile = jest.fn(({ native }) => {
    expect(native.identity.jars).toBe(64);
    return {
      precheck: () => {
        throw Object.assign(Error("model"), { code: "ERR_ASSERTION" });
      },
      prepare,
    };
  });
  const result = await readRun(await execute(compile));
  expect(compile).toHaveBeenCalledTimes(1);
  expect(prepare).not.toHaveBeenCalled();
  expect(result.outcomes[0]).toMatchObject({ reason: "verification" });
  expect(result.workers).toEqual([]);
}, 60_000);

function retryFixture(fault) {
  const identity = { ontologyIRI: "urn:fixture", versionIRI: null };
  const expected = {
    settings: {
      oracleVersion,
      effectiveSettings: {
        strict: false,
        loadAnnotationAxioms: true,
        missingImports: "THROW_EXCEPTION",
      },
    },
    witness: {
      identity,
      axioms: 1,
      importRequests: {},
      outcome: "a".repeat(64),
      closure: [
        {
          ...identity,
          axioms: 1,
          directImports: 0,
          documentIRI: "urn:fixture",
        },
      ],
    },
  };
  const attempts = [];
  const oracle = {
    identity: { jdk, version: oracleVersion, lockSha256: "a".repeat(64) },
    javaVmName,
    async performanceWorker(request, folder, sampleId) {
      expect(request.javaObservation).toBe(true);
      const path = join(folder, sampleId + "-request.json");
      await writeFile(path, ontologyRequestBytes(request));
      return { path, options: {} };
    },
  };
  const compile = jest.fn(() => ({
    precheck: ({ caseId, definition }) => {
      const { documentIRI, syntax } = definition.document;
      Object.assign(expected.settings.effectiveSettings, {
        documentIRI,
        syntax,
      });
      return {
        ...expected,
        binding: comparisonIdentity({
          caseId,
          definition,
          java: oracle.identity,
        }),
      };
    },
    prepare: (payload) => prepareNativeLoad({ ...payload, java: oracle }),
  }));
  measure.mockImplementation(
    async (
      { path, onWorkerClose },
      { caseId, executionId, sampleId },
      mode,
      timeout,
      stream,
    ) => {
      const {
        performance: { metric },
        imports,
      } = JSON.parse(await readFile(path, "utf8"));
      attempts.push(sampleId);
      if (!fault && attempts.length === 1)
        throw Object.assign(Error("instrument"), {
          workerStarted: true,
          code: "ERR_WORKING_SET_OBSERVATION",
        });
      const checkpoints = ["before", "after"].map((phase, i) => ({
        phase,
        rssBytes: 512,
        peakRssBytes: 1024 + i,
        heapTotalBytes: 512,
      }));
      const first = {
        caseId,
        executionId,
        sampleId,
        metric,
        protocol: "ontology-load/1",
        status: "completed",
        attempt: 1,
        sourceTransport: { root: "file-stream" },
        clock: "source-through-load",
        clockSource: "System.nanoTime",
        networkAttempts: 0,
        settings: expected.settings,
        ...expected.witness,
        sourceToLoadNanos: [13],
        wallNanos: [7],
      };
      if (attempts.length === 2)
        throw Object.assign(Error("deadline"), {
          workerStarted: true,
          code: "ABORT_ERR",
          checkpoints,
          progress: [first],
        });
      const pid = 918273;
      if (fault === "request") await writeFile(path, "{}");
      await completeJvm(
        path,
        { caseId, executionId, sampleId },
        fault === "close" ? () => {} : onWorkerClose,
        pid,
        2048,
        512,
      );
      if (metric === "process.peak-working-set") {
        const ids = { caseId, executionId, sampleId };
        for (const [index, point] of checkpoints.entries())
          stream.accept(
            { ...ids, ...point, heapUsedBytes: 1, kind: "checkpoint" },
            index,
          );
        const terminal = stream.accept(
          {
            ...ids,
            kind: "sample",
            protocol: first.protocol,
            metric,
            attempt: 1,
            settings: expected.settings,
            clock: first.clock,
            clockSource: first.clockSource,
            sourceTransport: {
              root: "file-stream",
              imports: imports.map(({ documentIRI }) => ({
                documentIRI,
                transport: "file-stream",
              })),
            },
            networkAttempts: 0,
            importRequests: {},
            status: "failed",
            phase: "public-load",
            category: "UnparsableOntologyException",
          },
          2,
        );
        return { ...terminal, checkpoints };
      }
      if (fault === "refusal")
        return {
          status: "failed",
          checkpoints,
          levels: [
            first,
            {
              ...first,
              kind: "sample",
              attempt: 2,
              status: "failed",
              phase: "source-construction",
              category: "IOException",
              sourceToLoadNanos: [],
              wallNanos: [],
              sourceToLoadRefusalNanos: [4],
            },
          ],
        };
      return {
        status: "completed",
        checkpoints,
        levels: [
          first,
          { ...first, attempt: 2, sourceToLoadNanos: [11], wallNanos: [5] },
        ],
      };
    },
  );
  return { attempts, compile };
}

test.each(["both", "process.peak-working-set"])(
  "native %s refusal retains and reopens its own launch",
  async (metric) => {
    if (metric === "process.peak-working-set") modelJsonBoundary();
    const { execute, request } = await trial("1", metric);
    const { compile } = retryFixture("refusal");
    const result = await readRun(await execute(compile));
    const [worker] = result.workers;
    expect(worker).toMatchObject({
      status: "refused",
      peak: [1024, 1025],
      jvm: { collector: "G1" },
    });
    if (metric === "both")
      expect(worker).toMatchObject({ load: [13], refusalLoad: 4 });
    else {
      expect(worker.refusal.phase).toBe("public-load");
      for (const key of ["load", "manager", "refusalLoad", "refusalManager"])
        expect(worker).not.toHaveProperty(key);
    }
    const path = join(directory, request.run + ".java-");
    const launch = JSON.parse(await readFile(path + "launch", "utf8"));
    const pin = JSON.parse(await readFile(path + "1.pin", "utf8"));
    expect(pin).toMatchObject({ pid: 918273, sampleId: worker.sampleId });
    expect(launch.javaSha256).toBe(comparisonIdentity([pin]));
    const { reopenBatchJava } = await import("./batch-java.mjs");
    const reopen = () =>
      reopenBatchJava(
        directory,
        result,
        { jdk, javaVmName },
        launch.javaSha256,
      );
    await reopen();
    await writeFile(path + "1.918273.jvm.json", "{}");
    await expect(reopen()).rejects.toThrow(/Invalid comparison JVM/);
  },
  60_000,
);

test("one compilation, distinct attempts and retained progress after retry", async () => {
  const { execute, request } = await trial("2");
  const { attempts, compile } = retryFixture();
  const result = await readRun(await execute(compile));
  expect(compile).toHaveBeenCalledTimes(1);
  expect(new Set(attempts).size).toBe(3);
  const path = join(directory, request.run + ".java-");
  expect(JSON.parse(await readFile(path + "launch", "utf8"))).toMatchObject({
    jdk,
    javaVmName,
  });
  expect(JSON.parse(await readFile(path + "3.pin", "utf8"))).toMatchObject({
    sampleId: attempts[2],
    pid: 918273,
  });
  expect(result.workers.map((w) => w.jvm)).toEqual([
    undefined,
    undefined,
    expect.objectContaining({
      collector: "G1",
      initialHeapBytes: 512 * 1024 ** 2,
    }),
  ]);
  expect(JSON.stringify(result)).not.toContain("918273");
  expect(result.workers.map(({ sampleId }) => sampleId)).toEqual(attempts);
  expect(result.workers).toMatchObject([
    { round: 1, status: "lost", reason: "sampler" },
    {
      round: 2,
      status: "timeout",
      reason: "deadline",
      peak: [1024, 1025],
      load: [13],
      manager: [7],
    },
    {
      round: 3,
      status: "loaded",
      peak: [1024, 1025],
      load: [13, 11],
      manager: [7, 5],
    },
  ]);
}, 60_000);

test.each([
  ["request", /Changed native JVM request/],
  ["close", /Missing or consumed JVM completion/],
])(
  "native rejects altered %s before accepting a successful launch",
  async (fault, error) => {
    const { compile } = retryFixture(fault);
    const { precheck, prepare } = compile();
    const payload = {
      directory,
      caseId: "1".repeat(64),
      executionId: "2".repeat(64),
      sampleId: "3".repeat(64),
      metric: "both",
      limits: {
        javaHeapMiB: 2048,
        javaInitialHeapMiB: 512,
        javaCollector: "G1",
      },
      definition: {
        document: {
          documentIRI: "urn:fixture",
          syntax: "functional",
          path: join(directory, "fixture"),
        },
        imports: [],
      },
    };
    const { launch, takeJava } = await prepare({
      ...payload,
      expected: precheck(payload),
    });
    await launch();
    await expect(takeJava(jest.fn())).rejects.toThrow(error);
  },
  60_000,
);

const windows = process.platform === "win32" ? test : test.skip;

function modelJsonBoundary() {
  // Model the JSON boundary without launching a Job, compiler or worker.
  jest
    .spyOn(globalThis, "structuredClone")
    .mockImplementation((value) => JSON.parse(JSON.stringify(value)));
}

function controlledJob(fault) {
  modelJsonBoundary();
  const { compile } = retryFixture();
  dispatch.mockImplementation(async (payload) => {
    const { grant, ...request } = JSON.parse(JSON.stringify(payload));
    expect(request).not.toHaveProperty("consumerDirectory");
    expect(request).not.toHaveProperty("packageDirectory");
    if (fault === "unused") return {};
    return withComparisonController(grant, async () => {
      const prepared = await runInstalledProtocol(
        request,
        nativeHost(),
        compile,
      );
      if (fault === "handoff") return { ...prepared, bytes: 0 };
      return prepared;
    });
  });
  return compile;
}

windows.each([
  ["missing", /Missing frozen document/u],
  ["corrupt", /wrong digest/u],
])(
  "native measure refuses a %s document before dispatch",
  async (fault, error) => {
    documentFault = fault;
    await expect(command()).rejects.toThrow(error);
    expect(dispatch).not.toHaveBeenCalled();
  },
  60_000,
);

windows(
  "native measure refuses a missing jar before dispatch",
  async () => {
    await command("--dry-run");
    badPin = verified.find((path) => path.endsWith(".jar"));
    expect(badPin).toBeDefined();
    await expect(command()).rejects.toThrow();
    expect(dispatch).not.toHaveBeenCalled();
  },
  60_000,
);

windows(
  "native measure returns only the sealed path with original units",
  async () => {
    const compile = controlledJob();
    const path = await command();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(compile).toHaveBeenCalledTimes(1);
    const { run, workers, end } = await readRun(path);
    expect(path).toBe(join(directory, run.run + ".jsonl"));
    expect(end.state).toBe("complete");
    expect(workers).toMatchObject([
      { status: "lost", reason: "sampler" },
      { status: "timeout", peak: [1024, 1025], load: [13], manager: [7] },
      { status: "loaded", load: [13, 11], manager: [7, 5] },
    ]);
    expect(await readFile(path, "utf8")).not.toContain(
      JSON.stringify(directory).slice(1, -1),
    );
  },
  60_000,
);

windows(
  "native measure requires a consumed grant",
  async () => {
    const compile = controlledJob("unused");
    await expect(command()).rejects.toThrow(/Unused controller grant/u);
    expect(compile).not.toHaveBeenCalled();
  },
  60_000,
);

windows(
  "invalid native handoff recovers only as interrupted",
  async () => {
    controlledJob("handoff");
    await expect(command()).rejects.toThrow(/Invalid controller handoff/u);
    await performanceCommand(
      ["recover", "--directory", directory],
      join(directory, "lock.sqlite"),
    );
    const runs = await performanceCommand(
      ["list", "--directory", directory],
      join(directory, "lock.sqlite"),
    );
    expect(runs).toMatchObject([{ state: "interrupted" }]);
  },
  60_000,
);
