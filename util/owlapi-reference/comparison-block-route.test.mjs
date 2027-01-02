import {
  completeJvm,
  javaVmName,
  jdk,
} from "../../test/comparison-jvm-fixture.mjs";
import { jest } from "@jest/globals";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import * as os from "node:os";
import * as child from "node:child_process";

// Intercept before the Job module captures promisify(execFile).
jest.unstable_mockModule("node:child_process", () => ({
  ...child,
  execFile(file, args, options, callback) {
    launch(file, args).then(() => callback(null, { stderr: "" }), callback);
  },
}));
const admission = await import("../performance/subject.mjs");
const registry = await import("../../scripts/public-registry-consumer.mjs");
const { PACKAGE_NAME, PACKAGE_VERSION } =
  await import("../../scripts/package-identity.mjs");
const locks = await import("../../scripts/comparison-host-lock.mjs");
const campaign = await import("./comparison-campaign.mjs");
const subject = await import("./comparison-subject.mjs");
const fixtures = await import("./comparison-fixtures.mjs");
const oracle = await import("./comparison-oracle.mjs");
const performance = await import("./comparison-performance.mjs");
const evidence = await import("./comparison-evidence.mjs");
const { comparisonIdentity, sha256 } = evidence;
let root, phase, scratch, events, fault;
jest.unstable_mockModule("./comparison-evidence.mjs", () => ({
  ...evidence,
  async publishComparisonJson(directory, name, data) {
    if (name === "block-completion.json" && fault === "completion-error") {
      events.push("completion-error");
      // A failure after the file appeared does not supply a completion pin.
      await evidence.publishComparisonJson(directory, name, data);
      throw Error("interrupted completion");
    }
    return evidence.publishComparisonJson(directory, name, data);
  },
}));
const { readConsumerControls } =
  await import("../performance/runtime-index.mjs");
const { arch, cpus, release, tmpdir, totalmem } = os;
const lock = () => join(root, "fixture.sqlite");
const read = async (path) => JSON.parse(await readFile(path, "utf8"));
const save = (path, value) => writeFile(path, JSON.stringify(value));
const qos = "power-throttling-control/state=0/0";
const revision = campaign.currentComparisonRevision(process.cwd());
const manifestSha256 = sha256("helper");
const identity = {
  jars: Array.from({ length: 64 }, (_, i) => i),
  version: oracle.oracleVersion,
  lockSha256: sha256(await readFile(oracle.oracleLockPath)),
  jdk,
  harnessDigests: [sha256("harness")],
};
const observations = ({ memoryBudgetMiB, envelopeName }) =>
  [
    { kind: "start", intervalMs: 1000 },
    {
      kind: "admission",
      status: "admitted",
      reason: null,
      budgetMiB: memoryBudgetMiB,
      reserveBytes:
        envelopeName === "javaRdfLoad"
          ? 1024 ** 3
          : Math.max(
              2 * 1024 ** 3,
              Math.min(6 * 1024 ** 3, Math.floor(totalmem() / 5)),
            ),
      processor: {
        classification: fault === "affinity" ? "unknown" : "performance-only",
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
  ].map((event, i) => ({
    schemaVersion: 1,
    timestamp: new Date(i * 1000).toISOString(),
    availableRamBytes: 8 * 1024 ** 3,
    commitHeadroomBytes: 8 * 1024 ** 3,
    ...event,
  }));

// Keep both real transactions, but isolate them from Jest's shared producer lock.
jest.unstable_mockModule("../../scripts/comparison-host-lock.mjs", () => ({
  ...locks,
  withComparisonHostLock: (fn) => locks.withComparisonHostLock(fn, lock()),
  async dispatchComparisonController(fn, _, options) {
    const value = await locks.dispatchComparisonController(fn, lock(), options);
    phase = "drained";
    if (fault === "registry-receipt") {
      const output = join(root, "attempt");
      const {
        required: [id],
      } = await read(join(output, "attempt.json"));
      await save(join(output, id, "js-cold-0-observed.json"), {});
    }
    return value;
  },
}));
async function launch(file, args) {
  const { runComparisonWorker } = await import("./compare-java-js.mjs");
  expect(file).toMatch(/powershell\.exe$/iu);
  const option = (key) => args[args.indexOf(key) + 1];
  const worker = option("-Worker"),
    path = option("-RequestFile");
  const { request, environment, block: input } = await read(path);
  const guarded = args.includes("-JavaRdfLoad");
  expect(guarded).toBe(environment.envelopeName === "javaRdfLoad");
  expect(worker).toMatch(/compare-java-js\.mjs$/u);
  expect(request).toEqual(input.request);
  scratch = Array.isArray(input.scratch)
    ? input.scratch
    : [join(input.scratch, "arm-0"), join(input.scratch, "arm-1")];
  const native = observations(environment);
  if (fault.startsWith("cpu-")) {
    native[1].cpu = {
      accountingSampleStartedAtMs: 1000,
      accountingSampleFinishedAtMs: 1000,
    };
    native[2].cpu = {
      accountingSampleStartedAtMs: 2000,
      accountingSampleFinishedAtMs: 2000,
      aggregatePercent: 50,
      byClass: [
        { efficiencyClass: 1, percent: 50 },
        { efficiencyClass: 0, percent: 50 },
      ],
      ...(fault !== "cpu-missing" && {
        performanceCoreActivity: {
          mask: "0x1",
          elapsed100ns: 10_000_000,
          busy100ns: fault === "cpu-busy" ? 7_500_001 : 7_500_000,
          jobLower100ns: fault === "cpu-quiet" ? 7_500_000 : 5_000_000,
          jobUpper100ns: 7_500_000,
        },
      }),
    };
  }
  const stream = native.map((event) => JSON.stringify(event) + "\n");
  await writeFile(environment.measurementHostPath, stream.slice(0, 2).join(""));
  const replace = jest.replaceProperty(process, "env", {
    ...process.env,
    OWLAPI_COMPARISON_JOB_MIB: option("-BudgetMiB"),
    OWLAPI_COMPARISON_NODE_HEAP_MIB: option("-NodeHeapMiB"),
    OWLAPI_COMPARISON_HOST_PATH: option("-HostObservationPath"),
  });
  try {
    await runComparisonWorker(
      guarded ? "--protected-java-rdf-load" : "--protected-comparison",
      path,
    );
  } finally {
    replace.restore();
  }
  await writeFile(environment.measurementHostPath, stream.join(""));
  phase = "exited";
  if (fault === "interrupt") throw Error("interrupted Job");
}
jest.unstable_mockModule("../performance/measurement-host.mjs", () => ({
  measurementHost: async ({ nodeHeapMiB, memoryBudgetMiB }) => ({
    environment: {
      platform: "win32",
      release: release(),
      arch: arch(),
      cpu: cpus()[0].model,
      runtime: process.version,
      heapMiB: nodeHeapMiB,
      jobMiB: memoryBudgetMiB,
      affinity: "0x1",
      power: "unavailable",
      qos,
      clock: "source-through-load",
      sampler: "peak-working-set",
      compileCache: false,
    },
    outside: () => [2, 4, 100],
  }),
  preserveLoadWorkerFlags: jest.fn(),
}));
jest.unstable_mockModule("./comparison-campaign.mjs", () => ({
  ...campaign,
  async campaignEnvironment(request, environment) {
    if (!environment.campaignDirectory)
      return campaign.campaignEnvironment(request, environment, process.cwd());
    const { output } = campaign.comparisonCampaignPaths(
      environment,
      process.cwd(),
    );
    return {
      ...environment,
      outputDirectory: output,
      ...(environment.campaignPacked && {
        candidateDirectory: join(root, "packed", revision),
      }),
      campaignBinding: {
        sourceCommit: revision,
        harnessCommit: revision,
        host: { cohort: fault === "host" ? "other" : "fixture" },
      },
    };
  },
  campaignSubject: async (options) =>
    options.campaignPacked
      ? {
          identity: {
            mode: "INSTALLED_CANDIDATE",
            candidate: {
              package: { name: PACKAGE_NAME, version: PACKAGE_VERSION },
            },
            tarballSha256: sha256("archive"),
            contentSha256: await subject.installedContentDigest(root),
            dependencyGraphSha256: sha256("graph"),
          },
          packageDirectory: root,
          consumerDirectory: root,
        }
      : {
          source: true,
          dependencyGraphSha256: comparisonIdentity({}),
          lockSha256: sha256("lock"),
          runtimeContentSha256: comparisonIdentity([]),
        },
}));
jest.unstable_mockModule("./comparison-subject.mjs", () => ({
  ...subject,
  async installCandidate(candidateDirectory, output, options) {
    expect(candidateDirectory).toBe(root);
    expect(options).toMatchObject({
      measurement: true,
      offline: true,
      measurementCache: root,
    });
    const consumerDirectory = join(output, "consumer");
    fixtureConsumer(consumerDirectory);
    const resolved = pathToFileURL(join(root, "fixture.tgz")).href;
    const integrity =
      "sha512-" + createHash("sha512").update("archive").digest("base64");
    await save(join(consumerDirectory, "package-lock.json"), {
      lockfileVersion: 3,
      packages: {
        "": { dependencies: { owlapi: resolved } },
        "node_modules/owlapi": { resolved, integrity },
      },
    });
    return {
      consumerDirectory,
      packageDirectory: join(consumerDirectory, "node_modules", "owlapi"),
    };
  },
  captureSourceIdentity: async () => ({ mode: "SOURCE", head: revision }),
}));
jest.unstable_mockModule("../performance/subject.mjs", () => ({
  ...admission,
  async admitInstalledCandidate(directory, controls, path, coordinate, cache) {
    expect(cache).toBe(root);
    expect(path).toBe(join(root, "fixture.tgz"));
    expect(coordinate).toEqual({
      name: PACKAGE_NAME,
      version: PACKAGE_VERSION,
    });
    const verify = () => subject.installedContentDigest(directory);
    return {
      installed: await verify(),
      controlDigest: controls.digest,
      verify,
    };
  },
}));
const fixtureReads = [];
jest.unstable_mockModule("./comparison-fixtures.mjs", () => ({
  ...fixtures,
  resolveComparisonFixture: async (pin) => join(root, pin.sha256),
  async verifyPinnedFile(path, pin) {
    if (path !== join(root, pin.sha256))
      return fixtures.verifyPinnedFile(path, pin);
    fixtureReads.push(path);
    return fault !== "missing-input";
  },
}));
const metadata = { version: PACKAGE_VERSION, integrity: "fixture" };
jest.unstable_mockModule("../../scripts/public-registry-consumer.mjs", () => ({
  ...registry,
  fetchRegistryMetadata: async (version) => {
    expect(version).toBe(PACKAGE_VERSION);
    events.push("metadata");
    return metadata;
  },
  installRegistryConsumer({ directory, metadata: observed }) {
    expect(observed).toEqual(metadata);
    fixtureConsumer(directory);
  },
  verifyRegistryInstallation({ metadata: observed }) {
    expect(observed).toEqual(metadata);
    return {
      mode: "PUBLIC_REGISTRY",
      package: { name: PACKAGE_NAME, version: PACKAGE_VERSION },
      integrity: metadata.integrity,
    };
  },
}));
jest.unstable_mockModule("../performance/block-packed.mjs", () => ({
  async admitBlockPacked(start, candidate, options, directory, capture, prior) {
    expect(candidate.mode).toBe(
      start.packed ? "INSTALLED_CANDIDATE" : "PUBLIC_REGISTRY",
    );
    expect(options.registryMetadata).toEqual(
      start.packed ? undefined : metadata,
    );
    if (!options.campaignPacked)
      expect(options.campaignBinding).toBeUndefined();
    return siblings(
      [
        join(directory, "arm-0"),
        join(directory, "arm-1"),
        ...(options.balanced ? [join(directory, "arm-2")] : []),
      ],
      prior,
      candidate,
    );
  },
}));
jest.unstable_mockModule("../performance/block-subjects.mjs", () => ({
  async admitBlockSources(start, candidate, dirs, prior) {
    expect(candidate.sourceCommit).toBe(start.requestedSubject);
    return siblings(dirs, prior);
  },
}));
function fixtureConsumer(consumerDirectory) {
  const packageDirectory = join(consumerDirectory, "node_modules", "owlapi");
  mkdirSync(join(packageDirectory, "dist"), { recursive: true });
  writeFileSync(
    join(packageDirectory, "package.json"),
    JSON.stringify({
      name: PACKAGE_NAME,
      exports: { ".": "./index.js", "./apibinding": "./dist/index.js" },
    }),
  );
  for (const entry of ["index.js", "dist/index.js"])
    writeFileSync(join(packageDirectory, entry), "1");
  for (const name of [
    "package.json",
    "package-lock.json",
    "node_modules/.package-lock.json",
  ])
    writeFileSync(join(consumerDirectory, name), "{}");
}
async function siblings(dirs, prior, recipient) {
  const installations = [];
  for (const dir of dirs) {
    const consumerDirectory = join(dir, "consumer");
    const packageDirectory = join(consumerDirectory, "node_modules", "owlapi");
    if (!prior) {
      fixtureConsumer(consumerDirectory);
      if (recipient) await writeFile(join(dir, "package.tgz"), "archive");
    }
    installations.push({
      consumerDirectory,
      packageDirectory,
      runtimeEdges: [],
      controlDigest: (await readConsumerControls(consumerDirectory)).digest,
      ...(recipient &&
        (recipient.package
          ? { registryMetadata: metadata }
          : { candidateDirectory: root })),
      identity: recipient
        ? {
            ...(recipient.package ?? recipient.candidate.package),
            source: recipient.package ? "npm" : "archive",
            archive: sha256("archive"),
            installed: recipient.contentSha256,
            dependencies: [],
          }
        : {
            name: PACKAGE_NAME,
            version: PACKAGE_VERSION,
            source: "signed-source",
            dependencies: [],
            commit: revision,
            tree: "a".repeat(40),
            sourceSha256: sha256("tree"),
            packageLockSha256: sha256("lock"),
            developmentPinsSha256: sha256("pins"),
            node: process.versions.node,
            sourceNode: "22.10.0",
            patches: [],
            installed: await subject.installedContentDigest(consumerDirectory),
          },
    });
  }
  if (prior) expect(installations).toEqual(prior);
  return { installations, verify: async () => {} };
}
const strictAttempts = [{ parsingMode: "strict", status: "completed" }];
const common = ({
  caseId,
  executionId,
  document: { syntax, documentIRI },
}) => ({
  caseId,
  executionId,
  schemaVersion: 1,
  effectiveSettings: { syntax, documentIRI },
});
jest.unstable_mockModule("./comparison-oracle.mjs", () => ({
  ...oracle,
  admitReleasedClasspath: async () => ({ identity: {} }),
  comparisonJavaTools: () => ({ jdk: { identity: identity.jdk } }),
  verifyCompiledOracle: async () => {
    events.push(phase);
    return {
      javaVmName,
      identity,
      manifestSha256:
        fault === "changed" && phase === "drained"
          ? sha256("changed")
          : manifestSha256,
    };
  },
  compileComparisonOracle: async (options) => ({
    javaVmName,
    identity,
    helperBuild: { manifestSha256 },
    async performanceWorker(request, dir, name) {
      const path = join(dir, name + "-request.json");
      await writeFile(path, JSON.stringify(request) + "\n");
      return { args: [path, "unused"], options };
    },
    async run(request, dir) {
      events.push("java");
      const result = common(request);
      Object.assign(result.effectiveSettings, {
        strict: false,
        loadAnnotationAxioms: true,
        missingImports: "THROW_EXCEPTION",
      });
      Object.assign(result, {
        oracleVersion: oracle.oracleVersion,
        importRequests: {},
        networkAttempts: 0,
        structure: {
          status: fault === "different-model" ? "mismatch" : "match",
        },
        javaLoad: {
          status: "completed",
          ontology: { closure: [{}], counts: { axioms: 6 }, unparsedRdf: [] },
        },
      });
      await save(join(dir, "native-request.json"), request);
      await save(join(dir, "native-result.pending"), result);
      return { result, bytes: Buffer.from(JSON.stringify(result)) };
    },
  }),
  async executeComparisonProcess(_, args, { cwd, env }) {
    expect(env).not.toHaveProperty("NODE_OPTIONS");
    expect(env).not.toHaveProperty("NODE_COMPILE_CACHE");
    expect(args).toContain("--input-type=module");
    expect(args).toContain(
      "--max-old-space-size=" + JSON.parse(args.at(-3)).nodeHeapMiB,
    );
    mkdirSync(args.at(-2) + ".completed");
    events.push("js");
    const request = await read(args.at(-2));
    expect(request.consumerDirectory).toBe(join(scratch[1], "consumer"));
    const result = common(request);
    Object.assign(result.effectiveSettings, {
      behaviorProfileId: request.behaviorProfileId,
      defaultBehaviorProfileId: "normative-v1",
      parsingMode: request.parsingMode,
    });
    const name = "js-model.ofn";
    expect(cwd).toBe(request.consumerDirectory);
    await writeFile(join(dirname(args.at(-1)), name), "model");
    Object.assign(result, {
      networkRequests: [],
      importRequests: [],
      load: { status: "completed", closure: [{}], axioms: 6 },
      ...(request.scenario === "strict-first" && {
        loadAttempts: strictAttempts,
      }),
      functional: {
        status: "completed",
        artifact: { name, sha256: sha256("model"), byteLength: 5 },
      },
    });
    const bytes = Buffer.from(JSON.stringify(result));
    await writeFile(args.at(-1), bytes);
    return {
      exitCode: 0,
      stdout: JSON.stringify({
        schemaVersion: 1,
        caseId: request.caseId,
        executionId: request.executionId,
        stage: "js-load",
        sha256: sha256(bytes),
        byteLength: bytes.length,
      }),
    };
  },
}));
const checkpoints = [100, 200].map((peakRssBytes, i) => ({
  phase: i ? "after" : "before",
  rssBytes: 90,
  peakRssBytes,
  heapUsedBytes: 10,
  heapTotalBytes: 20,
  externalBytes: 4,
  arrayBufferBytes: 2,
}));
jest.unstable_mockModule("./comparison-performance.mjs", () => ({
  ...performance,
  async measureComparisonWorker(
    command,
    { caseId, executionId, sampleId, untimed, consumerDirectory },
    mode,
  ) {
    if (consumerDirectory) {
      events.push(untimed ? "precheck" : consumerDirectory);
      return {
        module: "dist/index.js",
        status: "completed",
        qos,
        checkpoints,
        axioms: 6,
        imports: 0,
        settings: sha256("settings"),
        importCounts: sha256("counts"),
        ...(untimed
          ? { outcome: sha256("model") }
          : fault === "cpu-control" &&
              consumerDirectory === join(scratch[0], "consumer")
            ? { load: [1800, 1200], manager: [1600, 900] }
            : { load: [900, 600], manager: [800, 450] }),
      };
    }
    events.push(sampleId);
    const request = await read(command.args.at(-2));
    const java = /^(?:source-)?java-/u.test(sampleId);
    if (java) {
      expect(request.javaObservation).toBe(true);
      await completeJvm(
        command.args.at(-2),
        { caseId, executionId, sampleId },
        command.onWorkerClose,
        events.length + 100,
        command.options.javaHeapMiB,
        command.options.javaInitialHeapMiB,
      );
    }
    if (java && fault === "timed-refusal")
      return {
        caseId,
        executionId,
        sampleId,
        kind: "sample",
        status: "failed",
        networkAttempts: 0,
        category: "UnloadableImportException",
        phase: "public-load",
        refusalNanos: [7],
        wallNanos: [],
        checkpoints: [],
      };
    if (!java) {
      expect(command.options.cwd).toBe(request.consumerDirectory);
      expect(JSON.parse(command.args.at(-3)).consumerDirectory).toBe(
        request.consumerDirectory,
      );
      expect(request.consumerDirectory).toBe(
        join(
          /block-\d+-a-/u.test(sampleId)
            ? join(scratch[1], "..", "arm-2")
            : scratch[1],
          "consumer",
        ),
      );
    }
    expect(request.performance.sampleId).toBe(sampleId);
    if (fault.startsWith("cpu-")) jest.advanceTimersByTime(10);
    if (
      (fault === "worker-error" && mode === "cold") ||
      (fault === "manager-error" && sampleId === "js-cold-1") ||
      (fault === "incomplete" && sampleId === "source-js-cold-1")
    )
      throw Error("private diagnostic");
    return {
      caseId,
      executionId,
      sampleId,
      kind: "sample",
      status: "completed",
      networkAttempts: 0,
      axioms:
        (fault === "wrong-count" && sampleId === "source-java-warm-0") ||
        (fault === "manager-count" && sampleId === "java-warm-0")
          ? 7
          : 6,
      ...(!java && {
        sourceTransport:
          request.sourceTransport === "stream" ||
          (!request.sourceTransport && fault === "ok")
            ? "stream"
            : "string",
      }),
      ...(sampleId.startsWith("source-") && {
        clock: "source-through-load",
        clockSource: java ? "System.nanoTime" : "process.hrtime.bigint",
        sourceTransport: {
          root: java
            ? "file-stream"
            : request.sourceTransport === "lazy-stream"
              ? "lazy-stream"
              : "eager-string",
          imports: [],
        },
        sourceToLoadNanos: [20],
        sourceToLoadRefusalNanos: [],
      }),
      wallNanos: Array.from(
        { length: mode === "cold" ? 1 : request.performance.repetitions },
        (_, i) => {
          if (fault === "warmup-unsettled" && i < 10) return 120;
          if (fault === "below-resolution" && sampleId.startsWith("block-0-b-"))
            return 120;
          return 12;
        },
      ),
      ...(!java &&
        request.scenario === "strict-first" && {
          loadSequences: [strictAttempts],
        }),
      checkpoints:
        mode !== "cold"
          ? []
          : java
            ? checkpoints.map(
                ({
                  phase,
                  rssBytes,
                  peakRssBytes,
                  heapUsedBytes,
                  heapTotalBytes,
                }) => ({
                  phase,
                  rssBytes,
                  peakRssBytes,
                  heapUsedBytes,
                  heapTotalBytes,
                }),
              )
            : fault === "above" && sampleId.startsWith("source-")
              ? checkpoints.map((point) => ({ ...point, peakRssBytes: 600 }))
              : checkpoints,
    };
  },
}));
// The legacy command chooses its run store under the user's home.
jest.unstable_mockModule("node:os", () => ({
  ...os,
  homedir: () => root ?? tmpdir(),
  tmpdir: () =>
    ["completion-error", "cleanup-error"].includes(fault) ? root : tmpdir(),
}));
const job = await import("./comparison-job.mjs");
jest.unstable_mockModule("./comparison-job.mjs", () => ({
  ...job,
  async removeComparisonScratch(path, failure) {
    await job.removeComparisonScratch(path, failure);
    if (fault === "cleanup-error" && !failure) {
      events.push(fault);
      throw Error("interrupted cleanup");
    }
  },
}));
const {
  publicLoadSampler,
  runBlockCampaign,
  runComparison,
  reopenProtectedBlock,
  readProfileReferences,
  printComparisonCommand,
} = await import("./compare-java-js.mjs");
const { performanceCommand } = await import("../performance.mjs");
const { printPerformanceCommand } = await import("../performance/cli.mjs");
const load = (action, ...args) =>
  performanceCommand([action, "--test", "comparison-load", ...args]);
const selection = (directory, envelope, scenario) => [
  "--directory",
  directory,
  "--scenario",
  scenario,
  "--input",
  "goodrelations",
  "--profile",
  "normative-v1",
  "--parsing-mode",
  "compatible",
  "--measure",
  "performance",
  ...(envelope ? ["--envelope", envelope] : []),
  "--cold-samples",
  "1",
  "--warmups",
  "0",
  "--repetitions",
  "1",
];
const { readRun, planDigest } = await import("../performance/records.mjs");
test("the public sampler retains the actual JVM pin for timed failures", async () => {
  const directory = await mkdtemp(join(tmpdir(), "timed-refusal-"));
  try {
    events = [];
    fault = "timed-refusal";
    const { compileComparisonOracle } = await import("./comparison-oracle.mjs");
    const request = { caseId: sha256("case"), executionId: sha256("run") };
    const sampler = publicLoadSampler({
      directory,
      environment: { measurement: true, comparisonMemory: { limits: {} } },
      java: await compileComparisonOracle({}),
      nativeRequest: request,
      jsRequest: request,
      block: true,
    });
    const retained = [];
    const sampleId = "java-warm-0";
    const sample = await sampler(
      {
        caseId: request.caseId,
        sampleId,
        mode: "warm",
        engine: "java",
        protocol: { repetitions: 1, warmups: 0 },
      },
      (pin, settings) => retained.push({ pin, settings }),
    );
    expect(sample).toMatchObject({ status: "failed", refusalNanos: [7] });
    expect(retained).toHaveLength(1);
    const [{ pin, settings }] = retained;
    expect(settings.maxHeapBytes).toBe(768 * 1024 ** 2);
    expect(pin).toEqual(
      await read(join(directory, sampleId + "-jvm-pin.json")),
    );
    const file = join(directory, sampleId + "-request.json");
    expect(pin.requestSha256).toBe(sha256(await readFile(file)));
    expect(pin.pin).toEqual({
      ...request,
      sampleId,
      pid: 101,
      sha256: sha256(await readFile(file + ".101.jvm.json")),
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

const windows = process.platform === "win32" ? test : test.skip;
const spelling = (path) => path.replaceAll("\\", "/") + "/";
windows(
  "refuses shared or indirect block directories before reservation",
  async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), "block-path-"));
    events = [];
    try {
      const output = join(root, "attempt");
      const direct = (directory, target = output) =>
        load(
          "measure",
          ...selection(directory, "standard", "direct-load"),
          "--output",
          spelling(target),
          "--registry-version",
          PACKAGE_VERSION,
        );
      for (const directory of [output, spelling(output), output.toUpperCase()])
        await expect(direct(directory)).rejects.toThrow(/distinct/);
      await expect(
        load(
          "schedule",
          ...selection(
            join(root, "runs", "FIXTURE"),
            "standard",
            "direct-load",
          ),
          "--suite",
          "paired-corpus",
          "--campaign",
          root,
          "--attempt",
          "fixture",
          "--offline",
        ),
      ).rejects.toThrow(/distinct/);
      expect(await readdir(root)).toEqual([]);
      const alias = join(root, "alias");
      const target = await mkdtemp(join(root, "real-"));
      await symlink(target, alias, "junction");
      const physicalOutput = join(target, "attempt");
      await expect(
        direct(physicalOutput, join(alias, "attempt")),
      ).rejects.toThrow(/Indirect/);
      await expect(
        direct(join(alias, "attempt"), physicalOutput),
      ).rejects.toThrow(/Indirect/);
      await expect(direct(output, target)).rejects.toThrow(/new block/);
      await expect(
        direct(join(root, "records"), join(target.toUpperCase(), "attempt")),
      ).rejects.toThrow(/Indirect/);
      expect(await readdir(target)).toEqual([]);
      expect(await readdir(root)).toHaveLength(2);
      expect(events).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
windows.each(["eager-string", "lazy-stream"])(
  "profile replay checks the root and retains the verified %s override",
  async (sourceTransport) => {
    root = await mkdtemp(join(await realpath(tmpdir()), "block-transport-"));
    events = [];
    phase = "job";
    fault = "ok";
    try {
      const { runs, output, pin } = await runBlockCampaign(
        {
          action: "run",
          suite: "paired-corpus",
          scenario: "direct-load",
          input: "goodrelations",
          profile: "normative-v1",
          parsingMode: "compatible",
          sourceTransport,
          measurements: ["performance"],
        },
        {
          campaignDirectory: root,
          campaignAttempt: "profile",
          offline: true,
          envelopeName: "standard",
          loadClock: "source-through-load",
          performanceProtocol: { coldSamples: 2, warmups: 0, repetitions: 1 },
        },
        join(root, "records"),
      );
      const view = await reopenProtectedBlock(runs, output, pin);
      expect(view.cases[0].verdict.status).toBe("passed");
      const references = readProfileReferences({ runs, output, pin });
      if (sourceTransport === "eager-string")
        await expect(references).rejects.toThrow(
          "Profile manager transport differs",
        );
      else {
        const [js, java] = await references;
        expect(js.sourceTransport).toBe("stream");
        expect(java).not.toHaveProperty("sourceTransport");
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);

windows(
  "profile references require the private signed block and retain only compatible manager owners",
  async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), "block-reference-"));
    events = [];
    phase = "job";
    fault = "ok";
    try {
      const { runs, output, pin } = await runBlockCampaign(
        {
          action: "run",
          suite: "paired-corpus",
          scenario: "direct-load",
          input: "goodrelations",
          measurements: ["performance"],
        },
        {
          campaignDirectory: root,
          campaignAttempt: "profile",
          offline: true,
          envelopeName: "standard",
          performanceProtocol: { coldSamples: 1, warmups: 0, repetitions: 1 },
        },
        join(root, "records"),
      );
      const input = { runs, output, pin };
      fixtureReads.length = 0;
      const view = await reopenProtectedBlock(runs, output, pin);
      expect(view.cases).toHaveLength(4);
      const { document } = await read(
        join(output, view.cases[0].caseId, "js-request.json"),
      );
      expect(fixtureReads).toEqual([document.path]);
      await reopenProtectedBlock(runs, output, pin);
      expect(fixtureReads).toEqual([document.path, document.path]);
      const mixed = join(dirname(runs[0]), "older.jsonl");
      const witness = '{"t":"plan","schema":2}\n';
      await writeFile(mixed, witness);
      for (const operation of [
        () => reopenProtectedBlock(runs, output, pin),
        () => readProfileReferences(input),
      ])
        await expect(operation()).rejects.toThrow(
          /Unsupported run version 2.*recorded reader/,
        );
      expect(await readFile(mixed, "utf8")).toBe(witness);
      await rm(mixed);
      const candidates = await readProfileReferences(input);
      expect(candidates.map((row) => row.engine)).toEqual([
        "java-owlapi-5.5.1",
        "java",
        "normative-v1",
      ]);
      for (const [i, row] of candidates.entries()) {
        const native = row.engine === "java";
        const { caseId, executionId } = view.cases[i === 2 ? 1 : 0];
        expect(row).toMatchObject({
          caseId,
          executionId,
          commit: revision,
          warmMs: 12 / 1e6,
          axioms: 6,
          run: view.run.roster[native ? 2 : 1],
          subject: { source: native ? "java-release" : "signed-source" },
          definition: {
            parsingMode: "compatible",
            input: { id: "goodrelations" },
          },
        });
        expect(row).not.toHaveProperty("sourceTransport");
        expect(Object.isFrozen(row.definition.input)).toBe(true);
      }
      for (const change of [
        { pin: { ...pin, sha256: sha256("other block") } },
        { runs: [...runs].reverse() },
        { previous: runs },
        { output: "." },
      ])
        await expect(
          readProfileReferences({ ...input, ...change }),
        ).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true });
    }
  },
  60000,
);

windows.each([
  "ok",
  "worker-error",
  "changed",
  "interrupt",
  "affinity",
  "registry",
  "registry-interrupt",
  "registry-receipt",
  "packed",
  "packed-default",
  "packed-override",
  "packed-manual",
])(
  "protected comparison joins native receipts and controller drain %s",
  async (problem) => {
    root = await mkdtemp(join(await realpath(tmpdir()), "block-route-"));
    events = [];
    phase = "job";
    const packed = problem.startsWith("packed");
    const diagnostic = problem.startsWith("packed-");
    const manual = problem === "packed-manual";
    const override = problem === "packed-override";
    const standalone = packed || problem.startsWith("registry");
    fault = problem === "registry-interrupt" ? "interrupt" : problem;
    scratch = [];
    const legacy = problem === "registry" || problem === "worker-error";
    const runs = legacy
      ? join(root, ".owlapi", "runs", "current")
      : join(root, "records");
    try {
      const output = standalone
        ? join(root, "attempt")
        : join(root, "runs", "fixture");
      if (packed) {
        await writeFile(join(root, "fixture.tgz"), "archive");
        await save(join(root, "candidate-manifest.json"), {
          package: { name: PACKAGE_NAME, version: PACKAGE_VERSION },
          tarball: { fileName: "fixture.tgz", sha256: sha256("archive") },
        });
      }
      const pending = legacy
        ? runComparison(
            {
              action: "run",
              suite: "paired-corpus",
              jsPerformanceOnly: true,
              scenario: "direct-load",
              input: "goodrelations",
              profile: "normative-v1",
              parsingMode: "compatible",
              measurements: ["performance"],
            },
            {
              ...(standalone
                ? { outputDirectory: output, registryVersion: PACKAGE_VERSION }
                : {
                    campaignDirectory: root,
                    campaignAttempt: "fixture",
                    offline: true,
                  }),
              envelopeName: "standard",
              performanceProtocol: {
                coldSamples: 1,
                warmups: 0,
                repetitions: 1,
              },
            },
          )
        : load(
            standalone ? "measure" : "schedule",
            ...selection(
              runs,
              problem === "ok"
                ? "javaRdfLoad"
                : diagnostic
                  ? undefined
                  : packed
                    ? "constrainedHost"
                    : "standard",
              packed ? "strict-first" : "direct-load",
            ),
            ...(manual
              ? [
                  "--memory-budget-mib",
                  "2304",
                  "--node-heap-mib",
                  "1536",
                  "--java-heap-mib",
                  "1024",
                ]
              : override
                ? ["--java-heap-mib", "896"]
                : []),
            ...(packed
              ? ["--candidate", root, "--private-cache", root, "--offline"]
              : ["--suite", "paired-corpus", "--js-performance-only"]),
            ...(standalone
              ? ["--output", spelling(output)]
              : ["--campaign", root, "--attempt", "fixture", "--offline"]),
            ...(problem.startsWith("registry")
              ? ["--registry-version", PACKAGE_VERSION]
              : []),
          );
      if (problem === "affinity") {
        await expect(pending).rejects.toThrow("Missing performance affinity");
        expect(events).toEqual([]);
        return;
      }
      if (
        problem === "ok" ||
        problem === "worker-error" ||
        problem === "registry" ||
        packed
      ) {
        const reply = await pending;
        expect(reply.status).toBe("verification-required");
        expect(reply.runs).toHaveLength(packed ? 3 : 2);
        for (const path of reply.runs) {
          const record = await readRun(path);
          expect(record.plan.protocol).toBe("comparison-load/1");
          if (diagnostic) {
            expect(record.plan.envelope).toBe("comparisonJob");
            expect(record.plan.comparisonMemory).toMatchObject({
              mode: "diagnostic",
              envelopeName: null,
              protocol: "ontology",
              requestedMemory: {
                jobMiB: manual ? 2304 : null,
                nodeHeapMiB: manual ? 1536 : null,
                javaHeapMiB: manual ? 1024 : override ? 896 : null,
              },
              limits: {
                windowsJobMiB: manual ? 2304 : 3072,
                nodeHeapMiB: 1536,
                javaHeapMiB: manual ? 1024 : override ? 896 : null,
              },
            });
          }
          if (packed && path === reply.runs[0]) {
            expect(record.cases[0].definition.loadSequence).toEqual([
              "strict",
              "compatible",
            ]);
            for (const steps of [
              ["compatible", "strict"],
              ["strict"],
              ["strict", "compatible", "strict"],
            ]) {
              const cases = structuredClone(record.cases);
              cases[0].definition.loadSequence = steps;
              expect(() => planDigest(record.plan, cases)).toThrow(
                /definition\/loadSequence/,
              );
            }
          }
          if (standalone)
            expect(record.plan.packages[0].source).toBe(
              packed ? "archive" : "npm",
            );
          expect(JSON.stringify(record)).not.toContain("owlapi-block-");
          expect(JSON.stringify(record)).not.toContain("private diagnostic");
        }
        expect(events).toContain("drained");
        for (const dir of scratch)
          await expect(readdir(dir)).rejects.toMatchObject({ code: "ENOENT" });
        expect(reply.output).toBe(output);
        for (const file of reply.runs) expect(dirname(file)).toBe(runs);
        const verify = (...args) =>
          load(
            "verify",
            "--output",
            spelling(reply.output),
            ...reply.runs.flatMap((file) => ["--run", file]),
            ...args,
          );
        const reopen = () => verify("--pin", JSON.stringify(reply.pin));
        const view = await reopen();
        if (problem === "worker-error" || problem === "ok") {
          const failed = problem === "worker-error";
          expect(view.cases[0].verdict.status).toBe(
            failed ? "incomplete" : "diagnostic-only",
          );
          const original = process.exitCode;
          const stdout = jest
            .spyOn(process.stdout, "write")
            .mockReturnValue(true);
          try {
            process.exitCode = 0;
            await printPerformanceCommand(
              [
                "verify",
                "--test",
                "comparison-load",
                "--output",
                reply.output,
                ...reply.runs.flatMap((file) => ["--run", file]),
                "--pin",
                JSON.stringify(reply.pin),
              ],
              performanceCommand,
            );
            expect(process.exitCode).toBe(failed ? 1 : 0);
            expect(JSON.parse(stdout.mock.calls[0][0])).toEqual(
              JSON.parse(JSON.stringify(view)),
            );
          } finally {
            stdout.mockRestore();
            process.exitCode = original;
          }
        }
        if (["registry", "worker-error", "ok"].includes(problem)) {
          const references = readProfileReferences({
            output,
            runs: reply.runs,
            pin: reply.pin,
          });
          if (problem === "ok")
            await expect(references).resolves.toMatchObject([
              { engine: "normative-v1" },
            ]);
          else
            await expect(references).rejects.toThrow(
              problem === "registry" ? /signed-source/ : /No successful/,
            );
        }
        if (packed) {
          await expect(verify()).rejects.toThrow("Expected one --pin");
          const changed = { ...reply.pin, sha256: sha256("other block") };
          await expect(
            verify("--pin", JSON.stringify(changed)),
          ).rejects.toMatchObject({
            code: "ERR_ASSERTION",
            actual: reply.pin.sha256,
            expected: changed.sha256,
          });
        }
        expect(view.eligible).toBe(false);
        if (diagnostic)
          expect(view.cases[0].budget).toEqual({ status: "unassessed" });
        expect(view.attachments).toHaveLength(packed ? 4 : 2);
        const path = join(output, "block-private.json");
        const bytes = await readFile(path);
        expect(reply.pin).toEqual({
          name: "block-private.json",
          byteLength: bytes.length,
          sha256: sha256(bytes),
        });
        const data = JSON.parse(bytes.toString("utf8"));
        expect(data.attachments).toEqual(view.attachments);
        expect(bytes.toString("utf8")).not.toMatch(
          /owlapi-block-|workerWindow|wallNanos|checkpoints|peakRssBytes/u,
        );
        if (problem === "worker-error") {
          expect(data.attachments[0].failure.message).toBe(
            "private diagnostic",
          );
          expect(view.cases[0].eligible).toBe(false);
        } else {
          await expect(
            reopenProtectedBlock([...reply.runs].reverse(), output, reply.pin),
          ).rejects.toThrow();
          await expect(
            reopenProtectedBlock(reply.runs, output, reply.pin, reply.runs),
          ).rejects.toThrow();
          fault = "missing-input";
          await expect(reopen()).rejects.toThrow(
            "Comparison input disappeared",
          );
          fault = problem;
          const caseDir = join(output, view.cases[0].caseId);
          if (packed) {
            const { pins } = data.javaEvidence;
            expect(pins.map(({ pin }) => pin.sampleId)).toEqual([
              "java-cold-0",
              "java-warm-0",
            ]);
            const file = join(
              caseDir,
              "java-cold-0-request.json." + pins[0].pin.pid + ".jvm.json",
            );
            const bytes = await readFile(file);
            const receipt = JSON.parse(bytes.toString("utf8"));
            expect(receipt.options).toStrictEqual(
              diagnostic
                ? problem === "packed-default"
                  ? []
                  : [manual ? "-Xmx1024m" : "-Xmx896m"]
                : ["-Xmx384m", "-Xms384m", "-XX:+UseG1GC"],
            );
            // Still valid G1 settings. Only the original pin detects the edit.
            await save(file, { ...receipt, regionBytes: 2 * 1024 ** 2 });
            await expect(reopen()).rejects.toThrow(/Changed private JVM/);
            await writeFile(file, bytes);
          } else expect(data.javaEvidence).toBeUndefined();
          for (const original of [
            join(caseDir, "js-model.ofn"),
            join(caseDir, "js-cold-0-observed.json"),
            join(output, "host-observations.jsonl"),
            path,
          ]) {
            const before = await readFile(original);
            await writeFile(
              original,
              Buffer.concat([before, Buffer.from(" ")]),
            );
            await expect(reopen()).rejects.toThrow();
            await writeFile(original, before);
          }
          expect(await reopen()).toEqual(view);
        }
      } else {
        await expect(pending).rejects.toThrow(
          problem === "changed"
            ? /Changed comparison Java binding/
            : problem === "registry-receipt"
              ? /Changed native worker receipt/
              : /interrupted Job/,
        );
        expect(
          (await readdir(runs)).filter((name) =>
            name.endsWith(".partial.jsonl"),
          ),
        ).toHaveLength(2);
      }
      expect(
        events.filter((event) =>
          [
            "js",
            "java",
            "js-cold-0",
            "js-warm-0",
            "java-cold-0",
            "java-warm-0",
          ].includes(event),
        ),
      ).toEqual(
        packed
          ? [
              "js",
              "java",
              "js-cold-0",
              "java-cold-0",
              "js-warm-0",
              "java-warm-0",
            ]
          : ["js", "java", "js-cold-0", "js-warm-0"],
      );
      for (const dir of scratch)
        expect(events).toContain(join(dir, "consumer"));
      if (standalone)
        expect(events.filter((event) => event === "metadata")).toHaveLength(
          packed ? 0 : 1,
        );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);

function activityClock() {
  // Roster IDs use new Date(), while worker windows use Date.now().
  jest.useFakeTimers({
    now: 1500,
    doNotFake: [
      "nextTick",
      "performance",
      "hrtime",
      "setImmediate",
      "queueMicrotask",
    ],
  });
}

windows.each([
  ["cpu-quiet", 0, null],
  ["cpu-limit", 25, null],
  ["cpu-busy", 25.00001, "background-cpu-limit-exceeded"],
  ["cpu-missing", null, "host-accounting-incomplete"],
])(
  "ordinary paired replay assesses sealed activity: %s",
  async (kind, peak, reason) => {
    root = await mkdtemp(join(await realpath(tmpdir()), "block-activity-"));
    events = [];
    phase = "job";
    fault = kind;
    activityClock();
    try {
      fixtureConsumer(root);
      const reply = await runBlockCampaign(
        {
          action: "run",
          suite: "paired-corpus",
          scenario: "direct-load",
          input: "goodrelations",
          profile: "normative-v1",
          parsingMode: "compatible",
          measurements: ["performance"],
        },
        {
          campaignDirectory: root,
          campaignAttempt: "activity",
          campaignPacked: true,
          offline: true,
          envelopeName: "standard",
          reservedHost: true,
          backgroundCpuLimit: 25,
          performanceProtocol: { coldSamples: 1, warmups: 0, repetitions: 1 },
        },
        join(root, "records"),
      );
      jest.useRealTimers();
      const reopen = () =>
        reopenProtectedBlock(reply.runs, reply.output, reply.pin);
      const view = await reopen();
      expect(view.eligible).toBe(false);
      expect(view.measurement).toMatchObject({
        status: reason ? "diagnostic" : "timing-review",
        reasons: reason ? [reason] : [],
        plannedWorkers: 4,
        observedWorkers: 4,
        completedWorkers: 4,
        missing: [],
        hostEvidenceSha256: view.receipt.telemetry,
        backgroundActivity: {
          limit: 25,
          intervals: 1,
          coveredIntervals: peak === null ? 0 : 1,
          complete: peak !== null,
          meanCorePercent: peak,
          peakCorePercent: peak,
        },
      });
      expect(JSON.stringify(view.measurement)).not.toMatch(
        /processor|workerWindow|observations|producers/u,
      );
      const receipt = join(
        reply.output,
        view.cases[0].caseId,
        "js-cold-0-observed.json",
      );
      const sample = await read(receipt);
      delete sample.workerWindow;
      await save(receipt, sample);
      await expect(reopen()).rejects.toThrow("Changed private block evidence");
      await rm(receipt);
      await expect(reopen()).rejects.toThrow("Changed private block evidence");
    } finally {
      jest.useRealTimers();
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);

windows.each([
  "named",
  "unnamed",
  "different-model",
  "above",
  "incomplete",
  "wrong-count",
  "manager-error",
  "manager-count",
])(
  "only matched explicit source loads get local peak credit: %s",
  async (kind) => {
    root = await mkdtemp(join(await realpath(tmpdir()), "block-peak-"));
    events = [];
    phase = "job";
    fault = kind;
    try {
      fixtureConsumer(root);
      const reply = await runBlockCampaign(
        {
          action: "run",
          suite: "paired-corpus",
          scenario: "direct-load",
          input: "goodrelations",
          profile: "normative-v1",
          parsingMode: "compatible",
          measurements: ["performance"],
        },
        {
          campaignDirectory: root,
          campaignAttempt: "peak",
          campaignPacked: true,
          offline: true,
          ...(kind !== "unnamed" && { envelopeName: "standard" }),
          loadClock: "source-through-load",
          performanceProtocol: { coldSamples: 2, warmups: 0, repetitions: 1 },
        },
        join(root, "records"),
      );
      const output = join(root, "runs", "peak");
      const view = await reopenProtectedBlock(reply.runs, output, reply.pin);
      expect(view.eligible).toBe(false);
      expect(view.control.status).toBe("pass");
      const [row] = view.cases;
      expect(row.eligible).toBe(false);
      expect(row.performance.sourceThroughLoad.comparison.coldComplete).toBe(
        kind !== "different-model" && kind !== "incomplete",
      );
      const managerFailed =
        kind === "manager-error" || kind === "manager-count";
      const incomplete =
        managerFailed || kind === "incomplete" || kind === "wrong-count";
      const diagnostic = kind === "different-model";
      expect(row.performance.comparison.status).toBe(
        diagnostic || managerFailed ? "diagnostic-only" : "qualified",
      );
      expect(row.verdict.status).toBe(
        incomplete ? "incomplete" : diagnostic ? "diagnostic-only" : "passed",
      );
      expect(
        view.measurement.reasons.includes("comparable-work-unverified"),
      ).toBe(incomplete || diagnostic);
      const original = process.exitCode;
      const stdout = jest.spyOn(process.stdout, "write").mockReturnValue(true);
      try {
        process.exitCode = 0;
        await printPerformanceCommand(
          [
            "verify",
            "--test",
            "comparison-load",
            "--output",
            output,
            ...reply.runs.flatMap((file) => ["--run", file]),
            "--pin",
            JSON.stringify(reply.pin),
          ],
          performanceCommand,
        );
        expect(process.exitCode).toBe(incomplete ? 1 : 0);
        expect(JSON.parse(stdout.mock.calls[0][0]).cases[0].verdict).toEqual(
          row.verdict,
        );
      } finally {
        stdout.mockRestore();
        process.exitCode = original;
      }
      if (managerFailed || kind === "wrong-count") {
        expect(row.budget.status).toBe("within-budget");
        return;
      }
      if (kind !== "named" && kind !== "above") {
        expect(row.budget).toEqual({ status: "unassessed" });
        return;
      }
      expect(row.budget).toEqual({
        status: kind === "above" ? "above-budget" : "within-budget",
        envelope: "standard",
        budgetSha256:
          "8ade9fc0753a22465f824b9f865cb327505fb65d45006dcc1bf23f6c67065c21",
        maximumRatio: 2,
        ratio: kind === "above" ? 3 : 1,
        javaPeakBytes: 200,
        jsPeakBytes: kind === "above" ? 600 : 200,
      });
      const archive = join(output, reply.pin.name);
      const data = await read(archive);
      expect(data.requestedEnvelope).toBe("standard");
      if (kind === "above") data.requestedEnvelope = "constrainedHost";
      else delete data.requestedEnvelope;
      await save(archive, data);
      const bytes = await readFile(archive);
      const earlier = await reopenProtectedBlock(reply.runs, output, {
        name: reply.pin.name,
        byteLength: bytes.length,
        sha256: sha256(bytes),
      });
      expect(earlier.cases[0].budget).toEqual({ status: "unassessed" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);

windows.each([
  ["performance", "completion"],
  ["legacy", "completion"],
  ["performance", "cleanup"],
  ["legacy", "cleanup"],
])(
  "%s reports the private archive on interrupted %s",
  async (route, stage) => {
    root = await mkdtemp(join(await realpath(tmpdir()), "block-interrupted-"));
    events = [];
    phase = "job";
    fault = stage + "-error";
    const original = process.exitCode;
    const legacy = route === "legacy";
    const directory = legacy
      ? join(root, ".owlapi", "runs", "current")
      : join(root, "records");
    const output = join(root, "runs", "pilot");
    const args = [
      ...selection(directory, "javaRdfLoad", "direct-load"),
      "--campaign",
      root,
      "--suite",
      "paired-corpus",
      "--packed",
      "--offline",
      "--balanced",
      "js-js",
    ];
    try {
      fixtureConsumer(root);
      const pilot = [...args, "--attempt", "pilot", "--balanced-pilot"];
      const stderr = jest.spyOn(process.stderr, "write").mockReturnValue(true);
      const diagnostic = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const stdout = jest.spyOn(process.stdout, "write").mockReturnValue(true);
      let archive;
      try {
        process.exitCode = 0;
        if (legacy) await printComparisonCommand(["run", ...pilot.slice(2)]);
        else
          await printPerformanceCommand(
            ["schedule", "--test", "comparison-load", ...pilot],
            performanceCommand,
          );
        expect(process.exitCode).toBe(legacy ? 2 : 1);
        expect(stdout).not.toHaveBeenCalled();
        if (legacy)
          expect(stderr).toHaveBeenCalledWith("interrupted " + stage + "\n");
        else expect(diagnostic).toHaveBeenCalledWith("interrupted " + stage);
        const reports = diagnostic.mock.calls.filter(
          ([name]) => name === "Private block archive:",
        );
        expect(reports).toHaveLength(1);
        archive = JSON.parse(reports[0][1]);
      } finally {
        stdout.mockRestore();
        diagnostic.mockRestore();
        stderr.mockRestore();
        process.exitCode = original;
      }
      expect(events.filter((event) => event === fault)).toHaveLength(1);
      if (stage === "cleanup") {
        const bytes = await readFile(join(output, "block-completion.json"));
        expect(archive.completion).toEqual({
          directory,
          receipt: {
            name: "block-completion.json",
            byteLength: bytes.length,
            sha256: sha256(bytes),
          },
        });
      } else expect(archive).not.toHaveProperty("completion");
      const bytes = await readFile(join(output, "block-private.json"));
      expect(archive.output).toBe(output);
      expect(archive.pin).toEqual({
        name: "block-private.json",
        byteLength: bytes.length,
        sha256: sha256(bytes),
      });
      const saved = await read(join(output, "block-completion.json"));
      expect(archive.runs).toEqual(
        saved.roster.map((id) => join(directory, id + ".jsonl")),
      );
      const before = events.length;
      const view = await load(
        "verify",
        "--output",
        archive.output,
        ...archive.runs.flatMap((file) => ["--run", file]),
        "--pin",
        JSON.stringify(archive.pin),
      );
      expect(view.eligible).toBe(false);
      await expect(
        load(
          "schedule",
          ...args,
          "--attempt",
          "confirm",
          "--pilot-attempt",
          "pilot",
          "--block-pilot",
          JSON.stringify({ directory, receipt: archive.pin }),
        ),
      ).rejects.toThrow("Invalid pilot completion pin");
      expect(events).toHaveLength(before);
      expect(await readdir(join(root, "runs"))).toEqual(["pilot"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);

windows.each(["planned", "warmup-unsettled", "below-resolution"])(
  "sealed balanced pilot replays private evidence and host for %s",
  async (status) => {
    root = await mkdtemp(join(await realpath(tmpdir()), "block-pilot-"));
    events = [];
    phase = "job";
    fault = status;
    const runs = join(root, "records");
    const next = join(root, "new-records");
    const request = {
      action: "run",
      suite: "paired-corpus",
      scenario: "direct-load",
      input: "goodrelations",
      profile: "normative-v1",
      parsingMode: "compatible",
      measurements: ["performance"],
    };
    const options = {
      campaignDirectory: root,
      campaignPacked: true,
      offline: true,
      ...(status !== "below-resolution" && { envelopeName: "javaRdfLoad" }),
      balancedKind: "js-js",
      performanceProtocol: { coldSamples: 1, warmups: 0, repetitions: 1 },
    };
    try {
      fixtureConsumer(root);
      const schedule = (attempt, ...args) =>
        load(
          "schedule",
          ...selection(
            attempt === "pilot" ? runs : next,
            options.envelopeName,
            "direct-load",
          ),
          "--campaign",
          root,
          "--suite",
          "paired-corpus",
          "--packed",
          "--offline",
          "--balanced",
          "js-js",
          "--attempt",
          attempt,
          ...args,
        );
      const pilot = await schedule("pilot", "--balanced-pilot");
      expect(pilot.completion.directory).toBe(runs);
      const confirmation = {
        ...options,
        campaignAttempt: "confirm",
        pilotAttempt: "pilot",
        blockPilot: pilot.completion,
      };
      const output = join(root, "runs", "pilot");
      const saved = await read(join(output, pilot.completion.receipt.name));
      const { plan, run } = await readRun(pilot.runs[0]);
      expect(plan.comparisonMemory).toMatchObject(
        status === "below-resolution"
          ? {
              mode: "balanced",
              envelopeName: null,
              envelope: { name: "standard" },
            }
          : { mode: "named", envelopeName: "javaRdfLoad" },
      );
      expect(saved).toMatchObject({
        mode: "pilot",
        pin: pilot.pin,
        roster: run.roster,
        previous: [],
        predecessor: null,
        follows: null,
        launch: run.launch,
      });
      expect(plan.packages.map(({ source }) => source)).toEqual([
        "archive",
        "java-release",
        "archive",
      ]);
      if (status !== "planned") {
        const before = events.length;
        expect(
          await runBlockCampaign(request, confirmation, runs),
        ).toMatchObject({
          status,
          evidence: { executionId: saved.executionId, pilot: { status } },
          completion: pilot.completion,
        });
        expect(events).toHaveLength(before);
        expect(await readdir(join(root, "runs"))).toEqual(["pilot"]);
        return;
      }
      const interrupted = join(runs, "20261231T000000Z-00000001.partial.jsonl");
      const witness = '{"t":"plan","schema":2}\n';
      await writeFile(interrupted, witness);
      const before = events.length;
      await expect(
        runBlockCampaign(request, confirmation, next),
      ).rejects.toThrow(/Unsupported run version 2.*recorded reader/);
      expect(events).toHaveLength(before);
      expect(await readFile(interrupted, "utf8")).toBe(witness);
      expect(await readdir(root)).not.toContain("new-records");
      await rm(interrupted);
      const refuse = (change) =>
        expect(runBlockCampaign(request, { ...confirmation, ...change }, runs))
          .rejects;
      await refuse({ blockPilot: undefined }).toThrow("Missing sealed pilot");
      await refuse({
        pilotAttempt: undefined,
        follows: pilot.campaign,
      }).toThrow("explicit pilot attempt");
      await refuse({ reservedHost: true }).toThrow(
        "Changed sealed pilot selection",
      );
      await refuse({
        performanceProtocol: { ...options.performanceProtocol, repetitions: 2 },
      }).toThrow("Changed sealed pilot selection");
      await refuse({
        blockPilot: {
          directory: runs,
          receipt: { ...pilot.completion.receipt, sha256: sha256("changed") },
        },
      }).toThrow("Changed pilot completion pin");
      const receipt = join(output, saved.caseId, "block-0-a-0-observed.json");
      const original = await readFile(receipt);
      await writeFile(receipt, Buffer.concat([original, Buffer.from(" ")]));
      await refuse({}).toThrow();
      await writeFile(receipt, original);
      expect(await readdir(join(root, "runs"))).toEqual(["pilot"]);
      fault = "host";
      await refuse({ campaignAttempt: "wrong-host" }).toThrow(
        "requires the pilot host",
      );
      fault = "confirm";
      const reply = await schedule(
        "confirm",
        "--pilot-attempt",
        "pilot",
        "--block-pilot",
        JSON.stringify(pilot.completion),
      );
      expect(reply.completion.directory).toBe(next);
      expect((await readRun(reply.runs[0])).plan.pilot).toBe(saved.executionId);
      expect(
        await read(
          join(root, "runs", "confirm", reply.completion.receipt.name),
        ),
      ).toMatchObject({
        mode: "confirmation",
        pilotReceipt: pilot.completion.receipt,
        pin: reply.pin,
      });
      expect(reply.completion.receipt.name).toBe("block-completion.json");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);

windows.each([
  ["control", "cpu-quiet", null],
  ["control", "cpu-busy", "background-cpu-limit-exceeded"],
  ["control", "cpu-missing", "host-accounting-incomplete"],
  ["control", "cpu-control", "comparable-work-unverified"],
  ["confirmation", "cpu-quiet", null],
  ["confirmation", "cpu-busy", "pilot-timing-unverified"],
])(
  "balanced %s verifies sealed activity and controls after %s",
  async (mode, kind, reason) => {
    root = await mkdtemp(join(await realpath(tmpdir()), "block-balanced-"));
    events = [];
    phase = "job";
    fault = kind;
    activityClock();
    try {
      fixtureConsumer(root);
      const schedule = (attempt, ...args) =>
        load(
          "schedule",
          ...selection(join(root, "records"), "javaRdfLoad", "direct-load"),
          "--campaign",
          root,
          "--suite",
          "paired-corpus",
          "--packed",
          "--offline",
          "--balanced",
          "js-js",
          "--reserved-host",
          "--background-cpu-limit",
          "25",
          "--attempt",
          attempt,
          ...args,
        );
      const verify = ({ output, runs, pin }) =>
        load(
          "verify",
          "--output",
          output,
          ...runs.flatMap((file) => ["--run", file]),
          "--pin",
          JSON.stringify(pin),
        );
      let reply;
      if (mode === "confirmation") {
        const pilot = await schedule("pilot", "--balanced-pilot");
        const view = await verify(pilot);
        expect(view.cases[0].balanced.mode).toBe("pilot");
        expect(view.measurement).toMatchObject({
          status: reason ? "diagnostic" : "timing-review",
          reasons: reason ? ["background-cpu-limit-exceeded"] : [],
        });
        // A quiet confirmation cannot repair an unverified pilot.
        phase = "job";
        fault = "cpu-quiet";
        jest.setSystemTime(1500);
        reply = await schedule(
          "confirm",
          "--pilot-attempt",
          "pilot",
          "--block-pilot",
          JSON.stringify(pilot.completion),
        );
      } else {
        reply = await schedule("control", "--balanced-blocks", "2");
      }
      const view = await verify(reply);
      expect(view.eligible).toBe(false);
      expect(view.control.status).toBe(
        kind === "cpu-control" ? "fail" : "pass",
      );
      expect(view.cases[0].balanced.mode).toBe(mode);
      expect(view.measurement).toMatchObject({
        status: reason ? "diagnostic" : "timing-review",
        reasons: reason ? [reason] : [],
        hostEvidenceSha256: view.receipt.telemetry,
        missing: [],
      });
      expect(view.measurement.completedWorkers).toBe(view.attachments.length);
      expect(JSON.stringify(view.measurement)).not.toMatch(
        /processor|workerWindow|observations|producers/u,
      );
    } finally {
      jest.useRealTimers();
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);
