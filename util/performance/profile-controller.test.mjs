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
import { delimiter, dirname, join } from "node:path";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import * as child from "node:child_process";
import * as tools from "../../scripts/java-toolchain.mjs";
import * as fixtures from "../owlapi-reference/comparison-fixtures.mjs";

let fault, root, graph, run;
// Keep the release lock, native request writer, launcher and result verifier.
// Substitute the external JDK, Maven files and historical Git qualification.
const jdk = { version: "25", vendor: "fixture", runtime: "25+1" };
const javaVmName = "OpenJDK 64-Bit Server VM";
const javaProcess = jest.fn();
const jfrCases = [
  "original",
  "replace-jfr",
  "replace-jvm",
  "remove-jvm",
  "unexpected-xms",
  "stale-execution",
];
jest.unstable_mockModule("node:child_process", () => ({
  ...child,
  spawn() {
    throw Error("Unexpected native sampler or Job");
  },
  spawnSync() {
    throw Error("Unexpected native tool");
  },
  execFile(file, ...args) {
    if (jfrCases.includes(fault)) return javaProcess(file, ...args);
    expect(file).toBe(process.execPath);
    expect(args[0][1]).toMatch(/webvowl-profile\.mjs$/u);
    expect(args[1].cwd).toBe(graph.consumerDirectory);
    const [, options, reply] = args;
    expect(options.timeout).toBe(180000);
    if (fault === "launch")
      return child.execFile(join(root, "absent.exe"), [], options, reply);
    if (fault === "timeout")
      return child.execFile(
        file,
        ["-e", "setTimeout(() => {}, 2000)"],
        { ...options, timeout: 100 },
        reply,
      );
    if (fault === "signal")
      return reply(
        Object.assign(Error("signal"), {
          signal: "SIGTERM",
          code: null,
          killed: false,
        }),
        "",
        "",
      );
    if (fault === "controller") throw Error("Controller lost");
    if (fault === "uncertified") return reply(null, "", "");
    return child.execFile(file, ...args);
  },
}));
jest.unstable_mockModule("../../scripts/java-toolchain.mjs", () => ({
  ...tools,
  observeSelectedJavaJdk(home) {
    expect(home).toBe(join(root, "jdk"));
    return { javaPath: join(home, "bin/java.exe"), identity: jdk, javaVmName };
  },
}));
jest.unstable_mockModule("../owlapi-reference/comparison-fixtures.mjs", () => ({
  ...fixtures,
  verifyPinnedFile(path, pin) {
    if (!path.endsWith(".jar")) return fixtures.verifyPinnedFile(path, pin);
    expect(path).toBe(join(root, "maven", pin.id));
    return true;
  },
}));
jest.unstable_mockModule(
  "../owlapi-reference/validate-released-oracle.mjs",
  () => ({ validateReleasedOracle: jest.fn() }),
);
jest.unstable_mockModule(
  "../owlapi-reference/run-import-closure-contract.mjs",
  () => ({
    compileOntologyReferenceOracles: (_, compiledOracleDirectory) => ({
      compiledOracleDirectory,
    }),
  }),
);
const { oracleLockPath, oracleVersion } =
  await import("../owlapi-reference/comparison-oracle.mjs");
const { readRun, recoverRuns } = await import("./records.mjs");

// Exercise the lock and one-use grant with a native observation fixture.
// No real Job, repository checkout, installed dependency or external service.
const windows = process.platform === "win32" ? test : test.skip;
const job = await import("../owlapi-reference/comparison-job.mjs");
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
// These helpers transitively load the oracle. Install the external JAR
// and toolchain fixtures above before importing the real digest code.
const { readConsumerControls } = await import("./runtime-index.mjs");
const { installedContentDigest } =
  await import("../owlapi-reference/comparison-subject.mjs");
async function signed({ commit }, scratch) {
  const consumerDirectory = join(scratch, "consumer");
  const packageDirectory = join(consumerDirectory, "node_modules/owlapi");
  mkdirSync(packageDirectory, { recursive: true });
  for (const path of [
    "package.json",
    "package-lock.json",
    "node_modules/.package-lock.json",
    "node_modules/owlapi/package.json",
  ])
    writeFileSync(join(consumerDirectory, path), "{}");
  const installed = await installedContentDigest(consumerDirectory);
  return {
    consumerDirectory,
    packageDirectory,
    controlDigest: (await readConsumerControls(consumerDirectory)).digest,
    runtimeEdges: [],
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
    if (fault === "replace-jfr")
      writeFileSync(join(root, run + ".profile", "profile.jfr"), "other");
    if (fault === "replace-jvm" || fault === "remove-jvm") {
      const file = join(
        root,
        run + ".profile",
        "profile-request.json.1234.jvm.json",
      );
      if (fault === "remove-jvm") rmSync(file);
      else {
        const receipt = JSON.parse(readFileSync(file));
        receipt.initialHeapBytes *= 2;
        writeFileSync(file, JSON.stringify(receipt));
      }
    }
    if (fault === "substitution")
      writeFileSync(join(root, run + ".profile", "report.json"), "{}");
    if (fault === "binding")
      writeFileSync(join(root, run + ".profile", "report.json.binding"), "{}");
    if (fault === "interrupt") throw Error("Controller interrupted");
    return prepared;
  },
}));
// Supply controlled requests at selection only. Run the public command,
// reference checks, Job controller, persistence and private readback together.
const selection = await import("./profile-selection.mjs");
const profileRequests = jest.fn();
const readProfileReferences = jest.fn();
jest.unstable_mockModule("./profile-selection.mjs", () => ({
  ...selection,
  profileRequests,
}));
jest.unstable_mockModule("../owlapi-reference/compare-java-js.mjs", () => ({
  readProfileReferences,
}));
const { performanceCommand } = await import("../performance.mjs");
const { reopenProfile } = await import("./profile-owner.mjs");

async function measureProfile(request, directory = root) {
  const { reference, fixture, source, method, profile } = request;
  if (reference) readProfileReferences.mockResolvedValueOnce([reference]);
  profileRequests.mockImplementationOnce(
    (values, commit, options, references) => {
      if (reference)
        expect(references.get(fixture).get(reference.engine).reference).toBe(
          reference,
        );
      return [request];
    },
  );
  const result = await performanceCommand(
    [
      "profile",
      "--directory",
      directory,
      ...(reference ? ["--reference", "{}"] : ["--part", "application"]),
    ],
    join(root, "host.sqlite"),
  );
  const path = join(directory, run + ".jsonl");
  const { end, workers } = await readRun(path);
  expect(result).toStrictEqual([
    {
      run,
      sha256: end.sha256,
      fixture,
      source,
      method,
      profile,
      trace: workers[0].phases[0].trace,
    },
  ]);
  return path;
}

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
function execute(menuId = "fixture", directory = root) {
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
    directory,
  );
}

windows(
  "guarded worker reaches private trace replay via one consumed Job grant",
  async () => {
    const directory = join(root, "first", "runs");
    const path = await execute("fixture", directory);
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
    await reopenProfile(directory, record);
    expect(readFileSync(path, "utf8")).not.toContain("application.json");
    const read = () =>
      performanceCommand(["profile", "--directory", directory, "--read", run]);
    expect((await read())[0].observation).toEqual(worker.phases[0]);
    writeFileSync(
      join(directory, run + ".profile", "report.json.binding"),
      "{}",
    );
    await expect(read()).rejects.toThrow("Application receipt mismatch");
  },
);
windows.each([
  ["launch", "launch"],
  ["timeout", "timeout"],
  ["signal", "exit"],
  ["chooser", "exit"],
])("seal the application %s refusal without a report", async (mode, reason) => {
  fault = mode;
  await expect(
    execute(mode === "chooser" ? "missing" : "fixture"),
  ).rejects.toThrow("No completed diagnostic");
  const path = join(root, run + ".jsonl");
  const { workers } = await readRun(path);
  expect(workers).toHaveLength(1);
  const [worker] = workers;
  expect(worker).toMatchObject({ status: "refused", reason });
  expect(worker).not.toHaveProperty("phases");
  expect(worker).not.toHaveProperty("binding");
  if (reason === "launch") {
    expect(worker).not.toHaveProperty("start");
    expect(worker).not.toHaveProperty("ms");
    expect(worker.outside).toBeNull();
  } else {
    expect(worker.start).toBeGreaterThan(0);
    expect(worker.ms).toBeGreaterThanOrEqual(0);
  }
  expect(readFileSync(path, "utf8")).not.toContain("application.json");
  expect(readdirSync(root)).not.toContain(run + ".partial.jsonl");
});
windows.each([
  "substitution",
  "binding",
  "interrupt",
  "uncertified",
  "guard",
  "controller",
])("withhold publication on %s", async (mode) => {
  fault = mode;
  if (mode === "guard")
    graph.sources.files.delete("src/app/js/ui/ontologySuggestions.js");
  await expect(execute()).rejects.toThrow(
    {
      interrupt: /Controller interrupted/u,
      substitution: /Application receipt mismatch/u,
      binding: /Application receipt mismatch/u,
      guard: /outside the pinned runtime graph/u,
      uncertified: /resolution signal/u,
      controller: /Controller lost/u,
    }[mode],
  );
  expect(readdirSync(root)).toContain(run + ".partial.jsonl");
  expect(readdirSync(root)).not.toContain(run + ".jsonl");
  if (mode === "interrupt") {
    const [path] = await recoverRuns(root);
    const record = await readRun(path);
    expect(record.end.state).toBe("interrupted");
    await reopenProfile(root, record);
  }
});

async function sourceReference(engine, axioms) {
  const { measurementCases, javaProfile } =
    await import("../owlapi-reference/comparison-cases.mjs");
  const { measurementMethod, javaIdentity } = await import("./plan.mjs");
  const { code: commit } = await measurementMethod();
  const java = engine === "java";
  const [entry] = measurementCases({
    suite: "paired-corpus",
    scenario: "direct-load",
    profile: java ? javaProfile : engine,
    parsingMode: "compatible",
    imports: "mapped",
    input: "syntax-jsonld",
  });
  const baseline = {
    caseId: entry.caseId,
    executionId: sha256("execution"),
    warmMs: 42,
    axioms,
    commit,
  };
  const subject = java
    ? await javaIdentity(
        {
          javaHome: join(root, "jdk"),
          mavenDirectory: join(root, "maven"),
          javaHeapMiB: 4096,
        },
        root,
      )
    : (await signed({ commit }, join(root, "reference"))).identity;
  return {
    baseline,
    reference: {
      ...baseline,
      definition: entry.definition,
      engine,
      subject,
      run: "20261231T110000Z-123456ab",
    },
  };
}

windows.each([undefined, "string"])(
  "instrumented and witness V8 commands bind distinct fresh requests to the same admitted trial (override %s)",
  async (sourceTransport) => {
    const launches = [];
    sampler.mockImplementation((command, ids, mode, timeout) => {
      const { args, options } = command;
      expect(command.file).toBe(process.execPath);
      expect(args[0]).toBe("--max-old-space-size=2048");
      expect(args.at(-4)).toMatch(/run-comparison-js.mjs$/u);
      expect(options.env.NODE_OPTIONS).toBeUndefined();
      expect(options.env.NODE_COMPILE_CACHE).toBeUndefined();
      expect(command.guard.check).toEqual(expect.any(Function));
      const {
        v8Profile: settings,
        consumerDirectory,
        runtimeIndex,
      } = JSON.parse(args.at(-3));
      expect(options.cwd).toBe(consumerDirectory);
      expect(sha256(readFileSync(runtimeIndex.path))).toBe(runtimeIndex.sha256);
      const request = JSON.parse(readFileSync(args.at(-2), "utf8"));
      const control = launches.length === 1;
      const sampleId = control ? "profile-control" : "profile";
      expect([mode, timeout]).toEqual(["warm", 126000]);
      expect(ids.sampleId).toBe(sampleId);
      expect(request).toMatchObject({
        caseId: ids.caseId,
        executionId: ids.executionId,
        behaviorProfileId: "normative-v1",
        loaderOptions: { remoteImports: false, missingImportHandling: "throw" },
        performance: { sampleId, warmups: 2, repetitions: 1, loadOnly: true },
      });
      expect(request.sourceTransport).toBe(sourceTransport);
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
            rootTransport: "string",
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
      launches.push({ ids, requestPath: args.at(-2) });
      return {
        status: "completed",
        networkAttempts: 0,
        wallNanos: [10000],
        axioms: 1,
        witness: { axioms: 1 },
        sourceTransport: "string",
      };
    });
    const evidence = await sourceReference("normative-v1", 1);
    if (sourceTransport) {
      evidence.reference.sourceTransport = sourceTransport;
      evidence.baseline.sourceTransport = sourceTransport;
    }
    const options = {
      method: "v8-stages",
      source: "signed-source",
      commit: evidence.baseline.commit,
      runCount: 1,
      samples: 1,
      ...evidence,
      profile: "normative-v1",
      fixture: "syntax-jsonld",
      cache: join(root, "cache"),
    };
    const measure = (patch) => measureProfile({ ...options, ...patch });
    const changed = { ...options.baseline };
    if (sourceTransport) delete changed.sourceTransport;
    else changed.sourceTransport = "string";
    await expect(measure({ baseline: changed })).rejects.toThrow(
      "Profile baseline differs",
    );
    await expect(
      measure({ baseline: { ...options.baseline, axioms: 2 } }),
    ).rejects.toThrow("Profile baseline differs");
    await expect(
      measure({
        reference: {
          ...options.reference,
          subject: {
            ...options.reference.subject,
            installed: sha256("different"),
          },
        },
      }),
    ).rejects.toThrow("Profile reference subject changed");
    expect(launches).toHaveLength(0);
    const path = await measure({});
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
    await expect(
      reopenProfile(root, record, {
        samples: 1,
        runCount: 1,
        baseline: { ...evidence.baseline, warmMs: 43 },
      }),
    ).rejects.toThrow("Changed profile baseline");
    const [view] = await performanceCommand([
      "profile",
      "--directory",
      root,
      "--read",
      run,
    ]);
    expect(view.observation).toEqual(worker.phases[0]);
    expect(view.attribution.baseline.warmMs).toBe(42);
    expect(view.definition.selectionSha256).toBe(
      comparisonIdentity({ baseline: evidence.baseline, samples: 1 }),
    );

    // A replacement report can have a valid manifest, trace and run seal.
    // The independently selected execution must still agree on --read.
    const { profileManifest, profileTrace } = await import("./records.mjs");
    const files = await reopenProfile(root, record);
    const report = JSON.parse(files.report);
    report.baseline.executionId = sha256("other execution");
    files.report = Buffer.from(JSON.stringify(report));
    writeFileSync(join(root, run + ".profile", "report.json"), files.report);
    const rows = readFileSync(path, "utf8")
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    const end = rows.pop();
    const row = rows.find(({ t }) => t === "worker");
    const [{ trace, ...observation }] = row.phases;
    row.phases[0].trace = profileTrace(
      row.binding,
      observation,
      trace.purpose,
      profileManifest(trace.purpose, false, files),
    );
    const lines = rows.map((item) => JSON.stringify(item) + "\n");
    const runIndex = rows.findIndex(({ t }) => t === "run");
    expect(runIndex).toBeGreaterThan(0);
    const body = lines.slice(runIndex).join("");
    delete end.sha256;
    end.sha256 = sha256(body + JSON.stringify(end) + "\n");
    writeFileSync(path, lines.join("") + JSON.stringify(end) + "\n");
    await reopenProfile(root, await readRun(path));
    await expect(
      performanceCommand(["profile", "--directory", root, "--read", run]),
    ).rejects.toThrow("Invalid private profile evidence");
    expect(launches).toHaveLength(2);
  },
);

function javaRequest(arg, name) {
  const folder = join(root, run + ".profile");
  expect(arg).toBe("@" + join(folder, name + "-java.args"));
  const args = readFileSync(arg.slice(1), "utf8")
    .split("\n")
    .map((line) => JSON.parse(line));
  const request = join(folder, name + "-request.json");
  expect(args.slice(-3)).toEqual([
    "RunOntologyComparisonCase",
    request,
    join(folder, name + "-result.pending"),
  ]);
  expect(args.filter((arg) => /^-X(?:ms|mx|X:[+-]Use.*GC)/u.test(arg))).toEqual(
    ["-Xmx2048m"],
  );
  const cp = args[args.indexOf("-cp") + 1].split(delimiter);
  const { orderedExecutionClasspath } = JSON.parse(
    readFileSync(oracleLockPath),
  );
  expect(cp.slice(1)).toEqual(
    orderedExecutionClasspath.map((id) => join(root, "maven", id)),
  );
  return JSON.parse(readFileSync(request));
}

function nativeReply({ schemaVersion, caseId, executionId }) {
  const ids = { schemaVersion, caseId, executionId };
  const documentIRI = "urn:owlapi:comparison:jsonld";
  const identity = {
    ontologyIRI: "urn:owlapi:jsonld:witness",
    versionIRI: null,
  };
  const bytes = Buffer.from(
    JSON.stringify({
      ...ids,
      oracleVersion,
      networkAttempts: 0,
      effectiveSettings: {
        documentIRI,
        syntax: "jsonld",
        format: "RDFJsonLDDocumentFormat",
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
      javaLoad: {
        status: "completed",
        ontology: {
          identity,
          counts: { axioms: 3 },
          imports: [],
          closure: [identity],
        },
      },
      nativeMembers: [
        {
          ...identity,
          documentIRI,
          axioms: 3,
          directImports: 0,
          declarations: [],
          modelSha256: sha256("fixture-model"),
        },
      ],
      importRequests: {},
      structure: { status: "not-requested" },
    }),
  );
  writeFileSync(join(root, run + ".profile", "native-result.pending"), bytes, {
    flag: "wx",
  });
  return JSON.stringify({
    ...ids,
    stage: "native-comparison",
    byteLength: bytes.length,
    sha256: sha256(bytes),
  });
}

windows.each(jfrCases)(
  "guarded JFR profile binds native precheck and recording (%s)",
  async (mode) => {
    fault = mode;
    const javaHome = join(root, "jdk");
    const java = join(javaHome, "bin/java.exe");
    const recording = Buffer.from([70, 76, 82, 0, 255]);
    let precheck, captured;
    javaProcess.mockReset().mockImplementationOnce((file, args, _, reply) => {
      expect(file).toBe(java);
      expect(args).toHaveLength(1);
      precheck = javaRequest(args[0], "native");
      expect(precheck).toMatchObject({
        nativeLoadWitness: true,
        compareStructure: false,
        sourceTransport: "file-stream",
        imports: [],
        document: {
          documentIRI: "urn:owlapi:comparison:jsonld",
          syntax: "jsonld",
        },
      });
      expect(precheck).not.toHaveProperty("performance");
      reply(null, nativeReply(precheck), "");
    });
    sampler.mockReset().mockImplementation((command, ids, kind, timeout) => {
      const folder = join(root, run + ".profile");
      const settings = join(folder, "load.jfc");
      expect([kind, timeout]).toEqual(["warm", 128000]);
      expect(command.file).toBe(java);
      expect(command.options).not.toHaveProperty("timeout");
      expect(command.args).toEqual([
        "-Xlog:jfr+startup=off",
        "-XX:FlightRecorderOptions=stackdepth=128",
        "-XX:StartFlightRecording=settings=" +
          settings +
          ",filename=" +
          join(folder, "profile.jfr") +
          ",dumponexit=true",
        expect.any(String),
      ]);
      expect(readFileSync(settings, "utf8")).toContain(
        "OWLOntologyManagerImpl::loadOntologyFromOntologyDocument",
      );
      const request = javaRequest(command.args.at(-1), "profile");
      expect(request).toMatchObject({
        caseId: precheck.caseId,
        executionId: precheck.executionId,
        document: precheck.document,
        sourceTransport: "file-stream",
        compareStructure: true,
      });
      expect(request.performance).toEqual({
        mode: "warm",
        sampleId: "profile",
        warmups: 2,
        repetitions: 2,
        coldSamples: 3,
      });
      captured = ids;
      expect(request.javaObservation).toBe(true);
      expect(request.javaRecording).toBe("load-profile");
      const pid = 1234;
      const options = ["-Xmx2048m"];
      if (mode === "unexpected-xms") options.push("-Xms128m");
      writeFileSync(
        join(folder, "profile-request.json." + pid + ".jvm.json"),
        JSON.stringify({
          ...ids,
          ...(mode === "stale-execution" && {
            executionId: sha256("other-run"),
          }),
          pid,
          ...jdk,
          javaVmName,
          vmVersion: jdk.runtime,
          options,
          maxHeapBytes: 2048 * 1024 ** 2,
          runtimeMaxBytes: 2048 * 1024 ** 2,
          initialHeapBytes: 128 * 1024 ** 2,
          collector: "G1",
          regionBytes: 1024 ** 2,
          disableExplicitGC: false,
          explicitGCInvokesConcurrent: false,
        }),
        { flag: "wx" },
      );
      command.onWorkerClose(pid);
      writeFileSync(join(folder, "profile.jfr"), recording, { flag: "wx" });
      return {
        status: "completed",
        networkAttempts: 0,
        wallNanos: [9000000, 8000000],
        axioms: 3,
      };
    });
    javaProcess.mockImplementationOnce((file, args, options, reply) => {
      const folder = join(root, run + ".profile");
      expect(file).toBe(java);
      expect(options.cwd).toBe(folder);
      expect(args).toEqual([
        "-Xmx256m",
        expect.stringMatching(/ReadLoadRecording\.java$/u),
        join(folder, "profile.jfr"),
        "2",
        "2",
      ]);
      expect(readFileSync(args[2])).toEqual(recording);
      reply(
        null,
        "window\t1250000\nwindow\t2500000\npause\t500000\nfamilies\t4\tload\ntotal\t4\n",
        "",
      );
    });
    const result = measureProfile({
      method: "jfr-method-trace",
      source: "java-release",
      samples: 2,
      ...(await sourceReference("java", 3)),
      javaHome,
      mavenDirectory: join(root, "maven"),
      runCount: 2,
      fixture: "syntax-jsonld",
      cache: join(root, "cache"),
    });
    if (mode !== "original") {
      await expect(result).rejects.toThrow(
        mode === "remove-jvm"
          ? "Missing or invalid private JVM evidence"
          : mode.startsWith("replace-")
            ? "Private trace mismatch"
            : "Invalid comparison JVM observation",
      );
      expect(readdirSync(root)).toContain(run + ".partial.jsonl");
      expect(readdirSync(root)).not.toContain(run + ".jsonl");
      return;
    }
    const record = await readRun(await result);
    expect(javaProcess).toHaveBeenCalledTimes(2);
    expect(sampler).toHaveBeenCalledTimes(1);
    const [worker] = record.workers;
    const [subject] = record.plan.packages;
    expect(subject).toMatchObject({
      source: "java-release",
      jars: 64,
      lockSha256: sha256(readFileSync(oracleLockPath)),
      jdkSha256: comparisonIdentity(jdk),
    });
    expect(worker.binding).toEqual({
      run,
      program: comparisonIdentity(record.cases[0]),
      subject: comparisonIdentity(subject),
      orderedIdentity: subject.orderedIdentity,
      maxHeapMiB: 2048,
      jdkSha256: subject.jdkSha256,
    });
    expect(captured).toEqual({
      caseId: worker.binding.program,
      executionId: comparisonIdentity(worker.binding),
      sampleId: "profile",
    });
    expect(record.cases[0].definition).toMatchObject({
      clock: "jfr-duration",
      releaseEligible: false,
    });
    expect(worker.status).toBe("completed");
    expect(worker.phases).toMatchObject([
      {
        samples: [{ windowMs: 1.25 }, { windowMs: 2.5 }],
        gcPauseMs: 0.5,
        totalSamples: 4,
        axioms: 3,
        trace: { purpose: "jfr-method-trace" },
      },
    ]);
    const folder = join(root, run + ".profile");
    expect(readFileSync(join(folder, "profile.jfr"))).toEqual(recording);
    const report = JSON.parse(readFileSync(join(folder, "report.json")));
    expect(report).toMatchObject({
      comparisonMemory: {
        mode: "diagnostic",
        envelopeName: null,
        limits: {
          javaHeapMiB: 2048,
          javaInitialHeapMiB: null,
          javaCollector: null,
        },
      },
      jvm: {
        collector: "G1",
        initialHeapBytes: 128 * 1024 ** 2,
        maxHeapBytes: 2048 * 1024 ** 2,
      },
      families: { load: 4 },
      windowsMs: [1.25, 2.5],
    });
    await reopenProfile(root, record);
    await expect(
      reopenProfile(root, record, {
        samples: 2,
        runCount: 2,
        baseline: { ...report.baseline, axioms: 1 },
      }),
    ).rejects.toThrow("Changed profile baseline");
    const [view] = await performanceCommand([
      "profile",
      "--directory",
      root,
      "--read",
      run,
    ]);
    expect(view.attribution.comparisonMemory).toEqual(report.comparisonMemory);
    expect(view.attribution.jvm).toEqual(report.jvm);
    expect(JSON.stringify(view)).not.toContain("profile-request.json");
    expect(view.attribution.jvm).not.toHaveProperty("pid");
    expect(view.attribution.jvm).not.toHaveProperty("options");
    const native = join(folder, "profile-request.json.1234.jvm.json");
    const original = readFileSync(native);
    const launch = join(folder, "jvm-launch.json");
    const saved = readFileSync(launch);
    expect(JSON.parse(saved)).toEqual({
      jdk,
      javaVmName,
      pin: { ...captured, pid: 1234, sha256: sha256(original) },
    });
    expect(JSON.stringify(record)).not.toMatch(
      /"pid"|profile-request|jvm-launch/u,
    );
    for (const [file, bytes] of [
      [native, original],
      [launch, saved],
    ]) {
      rmSync(file);
      await expect(reopenProfile(root, record)).rejects.toThrow(
        "Missing or invalid private JVM evidence",
      );
      writeFileSync(file, Buffer.concat([bytes, Buffer.from(" ")]));
      await expect(
        performanceCommand(["profile", "--directory", root, "--read", run]),
      ).rejects.toThrow("Private trace mismatch");
      writeFileSync(file, bytes);
    }
    report.jvm.initialHeapBytes *= 2;
    writeFileSync(join(folder, "report.json"), JSON.stringify(report));
    await expect(
      performanceCommand(["profile", "--directory", root, "--read", run]),
    ).rejects.toThrow("Private trace mismatch");
    expect(javaProcess).toHaveBeenCalledTimes(2);
  },
);
