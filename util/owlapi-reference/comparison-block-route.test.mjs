import { jest } from "@jest/globals";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { arch, cpus, release, tmpdir, totalmem } from "node:os";
import {
  PACKAGE_NAME,
  PACKAGE_VERSION,
} from "../../scripts/package-identity.mjs";
import * as locks from "../../scripts/comparison-host-lock.mjs";
import * as campaign from "./comparison-campaign.mjs";
import * as subject from "./comparison-subject.mjs";
import * as fixtures from "./comparison-fixtures.mjs";
import * as oracle from "./comparison-oracle.mjs";
import * as child from "node:child_process";
import * as performance from "./comparison-performance.mjs";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";
import { readConsumerControls } from "../performance/runtime-index.mjs";

let root, phase, scratch, events, fault;
const lock = () => join(root, "fixture.sqlite");
const read = async (path) => JSON.parse(await readFile(path, "utf8"));
const save = (path, value) => writeFile(path, JSON.stringify(value));
const qos = "power-throttling-control/state=0/0";
const revision = campaign.currentComparisonRevision(process.cwd());
const manifestSha256 = sha256("helper");
const identity = {
  version: oracle.oracleVersion,
  lockSha256: sha256(await readFile(oracle.oracleLockPath)),
  jdk: { version: "fixture" },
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
    return value;
  },
}));
jest.unstable_mockModule("node:child_process", () => ({
  ...child,
  execFile(file, args, options, callback) {
    launch(file, args).then(() => callback(null, { stderr: "" }), callback);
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
  scratch = input.scratch;
  const stream = observations(environment).map(
    (event) => JSON.stringify(event) + "\n",
  );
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
    const { output } = campaign.comparisonCampaignPaths(
      environment,
      process.cwd(),
    );
    return {
      ...environment,
      outputDirectory: output,
      campaignBinding: { sourceCommit: revision, harnessCommit: revision },
    };
  },
  campaignSubject: async () => ({
    source: true,
    dependencyGraphSha256: comparisonIdentity({}),
    lockSha256: sha256("lock"),
    runtimeContentSha256: comparisonIdentity([]),
  }),
}));
jest.unstable_mockModule("./comparison-subject.mjs", () => ({
  ...subject,
  captureSourceIdentity: async () => ({ mode: "SOURCE", head: revision }),
}));
jest.unstable_mockModule("./comparison-fixtures.mjs", () => ({
  ...fixtures,
  resolveComparisonFixture: async (pin) => join(root, pin.sha256),
  verifyPinnedFile: async (path, pin) =>
    path === join(root, pin.sha256)
      ? fault !== "missing-input"
      : fixtures.verifyPinnedFile(path, pin),
}));
jest.unstable_mockModule("../performance/block-subjects.mjs", () => ({
  async admitBlockSources(start, candidate, dirs, prior) {
    expect(candidate.sourceCommit).toBe(start.requestedSubject);
    const installations = [];
    for (const dir of dirs) {
      const consumerDirectory = join(dir, "consumer");
      const packageDirectory = join(
        consumerDirectory,
        "node_modules",
        "owlapi",
      );
      if (!prior) {
        await mkdir(join(packageDirectory, "dist"), { recursive: true });
        await save(join(packageDirectory, "package.json"), {
          name: PACKAGE_NAME,
          exports: { ".": "./index.js", "./apibinding": "./dist/index.js" },
        });
        for (const entry of ["index.js", "dist/index.js"])
          await writeFile(join(packageDirectory, entry), "1");
        for (const name of [
          "package.json",
          "package-lock.json",
          "node_modules/.package-lock.json",
        ])
          await save(join(consumerDirectory, name), {});
      }
      installations.push({
        consumerDirectory,
        packageDirectory,
        runtimeEdges: [],
        controlDigest: (await readConsumerControls(consumerDirectory)).digest,
        identity: {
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
  },
}));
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
      identity,
      manifestSha256:
        fault === "changed" && phase === "drained"
          ? sha256("changed")
          : manifestSha256,
    };
  },
  compileComparisonOracle: async () => ({
    identity,
    helperBuild: { manifestSha256 },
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
        structure: { status: "match" },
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
  async executeComparisonProcess(_, args, { cwd }) {
    events.push("js");
    const request = await read(args.at(-2));
    expect(request.consumerDirectory).toBe(join(scratch[1], "consumer"));
    const result = common(request);
    Object.assign(result.effectiveSettings, {
      behaviorProfileId: "normative-v1",
      defaultBehaviorProfileId: "normative-v1",
      parsingMode: "compatible",
    });
    const name = "js-model.ofn";
    await writeFile(join(cwd, name), "model");
    Object.assign(result, {
      networkRequests: [],
      importRequests: [],
      load: { status: "completed", closure: [{}], axioms: 6 },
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
      events.push(consumerDirectory);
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
          : { load: [900, 600], manager: [800, 450] }),
      };
    }
    events.push(sampleId);
    const request = await read(command.args.at(-2));
    expect(request.consumerDirectory).toBe(join(scratch[1], "consumer"));
    expect(request.performance.sampleId).toBe(sampleId);
    if (fault === "worker-error" && mode === "cold")
      throw Error("private diagnostic");
    return {
      caseId,
      executionId,
      sampleId,
      kind: "sample",
      status: "completed",
      networkAttempts: 0,
      axioms: 6,
      sourceTransport: "string",
      wallNanos: [12],
      checkpoints: mode === "cold" ? checkpoints : [],
    };
  },
}));
const { runBlockCampaign, reopenProtectedBlock } =
  await import("./compare-java-js.mjs");
const { readRun } = await import("../performance/records.mjs");
const windows = process.platform === "win32" ? test : test.skip;
windows.each(["ok", "worker-error", "changed", "interrupt", "affinity"])(
  "protected comparison joins native receipts and controller drain %s",
  async (problem) => {
    root = await mkdtemp(join(await realpath(tmpdir()), "block-route-"));
    events = [];
    phase = "job";
    fault = problem;
    scratch = [];
    const runs = join(root, "records");
    try {
      const pending = runBlockCampaign(
        {
          action: "run",
          suite: "paired-corpus",
          scenario: "direct-load",
          input: "goodrelations",
          profile: "normative-v1",
          parsingMode: "compatible",
          measurements: ["performance"],
          jsPerformanceOnly: true,
        },
        {
          campaignDirectory: root,
          campaignAttempt: "fixture",
          offline: true,
          envelopeName: problem === "ok" ? "javaRdfLoad" : "standard",
          performanceProtocol: { coldSamples: 1, warmups: 0, repetitions: 1 },
        },
        runs,
      );
      if (problem === "affinity") {
        await expect(pending).rejects.toThrow("Missing performance affinity");
        expect(events).toEqual([]);
        return;
      }
      if (problem === "ok" || problem === "worker-error") {
        const reply = await pending;
        expect(reply.status).toBe("verification-required");
        expect(reply.runs).toHaveLength(2);
        for (const path of reply.runs) {
          const record = await readRun(path);
          expect(record.plan.protocol).toBe("comparison-load/1");
          expect(JSON.stringify(record)).not.toContain("owlapi-block-");
          expect(JSON.stringify(record)).not.toContain("private diagnostic");
        }
        expect(events).toContain("drained");
        for (const dir of scratch)
          await expect(readdir(dir)).rejects.toMatchObject({ code: "ENOENT" });
        const output = join(root, "runs", "fixture");
        const reopen = () =>
          reopenProtectedBlock(reply.runs, output, reply.pin);
        const view = await reopen();
        expect(view.eligible).toBe(false);
        expect(view.attachments).toHaveLength(2);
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
          ["js", "java", "js-cold-0", "js-warm-0"].includes(event),
        ),
      ).toEqual(["js", "java", "js-cold-0", "js-warm-0"]);
      for (const dir of scratch)
        expect(events).toContain(join(dir, "consumer"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);
