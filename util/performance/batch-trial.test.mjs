import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";

import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { jest } from "@jest/globals";
import * as java from "../../scripts/java-toolchain.mjs";
import * as pinned from "../owlapi-reference/comparison-fixtures.mjs";
import { batchProgress } from "./batch-progress.mjs";
import { resolveComparisonMemory } from "../owlapi-reference/comparison-envelopes.mjs";

const jdk = { version: "21", vendor: "Vendor", runtime: "21+1" };
const javaVmName = "OpenJDK 64-Bit Server VM";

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
  verifyPinnedFile: async () => true,
}));
const { measureComparisonWorker } =
  await import("../owlapi-reference/comparison-performance.mjs");
const { newRunId, planDigest, readRun, recoverRuns } =
  await import("./records.mjs");
const { readBatchSuite } = await import("./batch-reader.mjs");
const { planBatchTrial } = await import("./batch-plan.mjs");
const { runInstalledProtocol, runVerifiedController } =
  await import("./runner.mjs");

const fixture = ["manager.createOWLOntologyManager", "model.IRI.create"];
let directory;
let selection;
let scratch;

beforeAll(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), "owlapi-group-")));
});

// Keep the native Java and progress tests independent of npm installation.
async function installFixture() {
  const archive = join(directory, "fixture.tgz");
  scratch = join(directory, "trial");
  await mkdir(scratch);
  await mkdir(join(directory, "package"));
  await writeFile(
    join(directory, "package/package.json"),
    JSON.stringify({ name: "@hadden-industries/owlapi", version: "0.1.0" }),
  );
  await writeFile(
    join(directory, "package/index.js"),
    'throw Error("unexpected execution")',
  );
  await createRequire(process.env.npm_execpath)("tar").c(
    { cwd: directory, gzip: true, file: archive },
    ["package/package.json", "package/index.js"],
  );
  selection = await planBatchTrial(
    {
      test: "api.batch",
      fixture,
      profile: ["normative-v1"],
      archive,
      warmups: "1",
      repetitions: "1",
      "syntax-count": "2",
      "import-closure-count": "2",
    },
    scratch,
  );
}

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true });
});

function observation(id, phase, measurement, behaviorProfileId) {
  return {
    kind: "observation",
    observation: {
      id,
      phase,
      index: 0,
      behaviorProfileId,
      consumed: { unit: "verification-count", count: 100 },
      measurement,
    },
  };
}

// A dependency-free local package goes through actual installation and
// authentication. Only the child is replaced. Never run a performance study.
async function execute(outcome, outside) {
  if (!selection) await installFixture();
  const { plan, cases, requests, subject } = selection;
  const { consumerDirectory, packageDirectory, runtimeEdges, controlDigest } =
    subject;
  const request = {
    plan,
    cases,
    requests,
    scratch,
    directory,
    consumerDirectory,
    packageDirectory,
    runtimeEdges,
    controlDigest,
    run: newRunId(),
  };
  const host = testHost(outside);
  let launches = 0;
  const prepare = ({ batch }) => {
    expect(batch.file).toBe(process.execPath);
    expect(batch.options.cwd).toBe(consumerDirectory);
    expect(batch.options.killSignal).toBe("SIGKILL");
    expect(batch.args).toContain("--max-old-space-size=2048");
    const [path, digest] = batch.args.slice(-2);
    return async (payload, mode, timeout, stream) => {
      launches++;
      const input = JSON.parse(await readFile(path, "utf8"));
      expect(comparisonIdentity(input)).toBe(digest);
      expect(input.runtimeIndex.sha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(input.packageDirectory).toBe(packageDirectory);
      expect(input.executionId).toBe(request.run);
      expect(input.nodeHeapMiB).toBe(host.environment.heapMiB);
      if (outcome === "binding")
        return measureComparisonWorker(batch, payload, mode, timeout, stream);
      expect(mode).toBe("warm");
      expect(timeout).toBe(120_000);
      if (outcome === "launch")
        throw Object.assign(Error("launch"), { workerStarted: false });
      stream.accept({
        kind: "ready",
        binding: {
          run: request.run,
          subject: comparisonIdentity(subject.identity),
          program: comparisonIdentity(cases[0]),
          installed: subject.identity.installed,
          node: process.version,
          nodeHeapMiB: 2048,
          gc: batch.args.includes("--expose-gc"),
        },
      });
      const { behaviorProfileId } = payload.row.definition;
      for (const id of fixture) {
        stream.accept(
          observation(id, "first-use", { wallMs: 0.125 }, behaviorProfileId),
        );
        stream.accept(observation(id, "warmup", null, behaviorProfileId));
        if (outcome === "timeout") {
          stream.guard.check();
          throw Object.assign(Error("timeout"), {
            workerStarted: true,
            code: "ABORT_ERR",
          });
        }
        stream.accept(
          observation(
            id,
            "measured",
            {
              wallMs: 0,
              sampledHeapDeltaBytes: -17,
            },
            behaviorProfileId,
          ),
        );
      }
      if (outcome === "postcheck") {
        stream.guard.check();
        throw Object.assign(Error("postcheck"), { workerStarted: true });
      }
      const result = stream.accept({ kind: "sample", status: "completed" });
      await mkdir(path + ".completed");
      stream.guard.check({ requireCompletion: true });
      if (outcome === "substitution") await writeFile(path, "{}");
      return { ...result, checkpoints: [] };
    };
  };
  const path = await runVerifiedController(request, subject, () =>
    runInstalledProtocol(request, host, prepare),
  );
  expect(launches).toBe(1);
  const record = await readRun(path);
  const receipt = {
    run: request.run,
    digest: planDigest(plan, cases),
    sha256: record.end.sha256,
  };
  if (outcome === "completed") {
    const suite = await readBatchSuite(path, receipt);
    expect(suite).toEqual({
      nodeVersion: process.version,
      behaviorProfileId: "normative-v1",
      results: fixture.map((id, i) => ({
        id,
        category: i
          ? "DataFactory & Structural Model"
          : "Manager & Configuration",
        verificationCount: 100,
        firstUseWallMs: 0.125,
        measurements: [{ wallMs: 0, sampledHeapDeltaBytes: -17 }],
        median: { wallMs: 0, sampledHeapDeltaBytes: -17 },
      })),
    });
    for (const change of [
      { run: newRunId() },
      { sha256: "0".repeat(64) },
      { digest: planDigest(plan, [changedCount(cases[0])]) },
    ])
      await expect(
        readBatchSuite(path, { ...receipt, ...change }),
      ).rejects.toThrow("Different batch");
  } else {
    await expect(readBatchSuite(path, receipt)).rejects.toThrow(
      "Unsuccessful API batch",
    );
  }
  return record;
}

function changedCount(row) {
  return { ...row, definition: { ...row.definition, runCount: 2 } };
}

test("one process and observation window for two ordered API workloads", async () => {
  const record = await execute("completed", (start, finish) => {
    expect(finish).toBeGreaterThanOrEqual(start);
    return [1, 2, 100];
  });
  expect(record.workers).toMatchObject([
    {
      status: "completed",
      idleRetries: 0,
      outside: [1, 2, 100],
      phases: fixture.map((id) => ({
        id,
        verificationCount: 100,
        warmupCount: 1,
        measurements: [{ wallMs: 0, sampledHeapDeltaBytes: -17 }],
      })),
    },
  ]);
}, 60_000);

test("the guarded child refuses an archive without the required API before timing", async () => {
  const record = await execute("binding", () => null);
  expect(record.workers[0]).toMatchObject({
    status: "refused",
    reason: "binding",
  });
  expect(record.workers[0]).not.toHaveProperty("phases");
}, 60_000);

test("bounded worker stdout terminates an unterminated oversized frame", async () => {
  const worker = {
    file: process.execPath,
    args: [
      "-e",
      "process.stdout.write('x'.repeat(4096));setInterval(()=>{},1000)",
    ],
    options: { killSignal: "SIGKILL" },
    maxBuffer: 1024,
  };
  await expect(
    measureComparisonWorker(worker, {}, "warm", 10000),
  ).rejects.toMatchObject({
    workerStarted: true,
    message: "Worker output exceeded its limit",
  });
}, 15000);

test("postcheck exit preserves the complete prefix without crediting success", async () => {
  const record = await execute("postcheck", () => null);
  expect(record.workers[0]).toMatchObject({
    status: "failed",
    reason: "exit",
    phases: fixture.map((id) => ({
      id,
      measurements: [{ sampledHeapDeltaBytes: -17 }],
    })),
  });
}, 60000);

test("failed launch has no attributed batch interval", async () => {
  const record = await execute("launch", () => {
    throw Error("Unexpected host polling");
  });
  expect(record.workers[0]).toMatchObject({
    status: "refused",
    reason: "launch",
  });
  expect(record.workers[0]).not.toHaveProperty("start");
}, 60_000);

test("recover completed warmups after host interruption", async () => {
  await expect(
    execute("timeout", () => {
      throw Error("Interrupted polling");
    }),
  ).rejects.toThrow("Interrupted polling");
  const [path] = await recoverRuns(directory);
  const record = await readRun(path);
  await expect(
    readBatchSuite(path, {
      run: record.run.run,
      digest: planDigest(selection.plan, selection.cases),
      sha256: record.end.sha256,
    }),
  ).rejects.toThrow("Interrupted API batch");
  expect(record.workers[0]).toMatchObject({
    status: "failed",
    reason: "timeout",
    phases: [{ id: fixture[0], warmupCount: 1, measurements: [] }],
  });
}, 60_000);

test("changed private batch input prevents publication", async () => {
  await expect(execute("substitution", () => null)).rejects.toThrow();
}, 60_000);

test("direct JVM progress requires admitted versions, ordered groups and native heap units", () => {
  const payload = {
    executionId: "trial",
    subject: {
      version: "release",
      jdkSha256: "jdk",
      orderedIdentity: "release",
      maxHeapMiB: 2048,
    },
    row: {
      definition: {
        engine: "java",
        workloadIds: fixture,
        warmupCount: 0,
        runCount: 1,
      },
    },
  };
  const stream = batchProgress(payload, "21");
  const ready = {
    kind: "ready",
    javaVersion: "21",
    owlapiVersion: "release",
    maxHeapMiB: 2048,
  };
  for (const change of [
    { javaVersion: "17" },
    { owlapiVersion: "other" },
    { maxHeapMiB: 512 },
  ])
    expect(() => stream.accept({ ...ready, ...change })).toThrow();
  for (const requested of [null, 2047]) {
    const observed = batchProgress(
      {
        ...payload,
        subject: { ...payload.subject, maxHeapMiB: requested },
        row: { definition: { ...payload.row.definition, workloadIds: [] } },
      },
      "21",
      true,
    );
    observed.accept(ready);
    expect(() => observed.checkHeap(2048 * 1024 ** 2)).toThrow();
    const reply = observed.accept({ kind: "sample", status: "completed" });
    expect(reply.binding.maxHeapMiB).toBe(requested);
    observed.checkHeap(2048 * 1024 ** 2 + 1);
    expect(() => observed.checkHeap(2047 * 1024 ** 2)).toThrow();
  }
  stream.accept(ready);
  expect(() =>
    stream.accept(observation(fixture[1], "first-use", { wallMs: 0 })),
  ).toThrow();
  for (const id of fixture) {
    stream.accept(observation(id, "first-use", { wallMs: 0.125 }));
    expect(() =>
      stream.accept(
        observation(id, "measured", {
          wallMs: 0.001,
          sampledHeapDeltaBytes: 3,
        }),
      ),
    ).toThrow();
    stream.accept(
      observation(id, "measured", { wallMs: 0.001, retainedHeapDeltaBytes: 3 }),
    );
  }
  expect(stream.accept({ kind: "sample", status: "completed" })).toMatchObject({
    status: "completed",
    phases: fixture.map((id) => ({
      id,
      measurements: [{ wallMs: 0.001, retainedHeapDeltaBytes: 3 }],
    })),
  });
});

function testHost(outside) {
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
    outside,
  };
}

test.each([undefined, 512, 2048])(
  "grouped source-file launch checks actual Serial capacity with Xmx %s",
  async (javaHeapMiB) => {
    const { prepareBatch } = await import("./batch-launch.mjs");
    const scratch = join(directory, "group-" + javaHeapMiB);
    await mkdir(scratch);
    const options = javaHeapMiB ? { javaHeapMiB } : {};
    const memory = await resolveComparisonMemory(
      { suite: "api-benchmarks" },
      options,
      fixture,
    );
    const { plan, cases, requests } = await planBatchTrial(
      {
        test: "api.batch",
        fixture,
        source: "java-release",
        "java-home": scratch,
        "maven-directory": scratch,
        "syntax-count": "2",
        "import-closure-count": "2",
        warmups: "0",
        repetitions: "1",
      },
      scratch,
      undefined,
      javaHeapMiB === 2048 ? undefined : { options, memory },
    );
    const payload = {
      executionId: newRunId(),
      caseId: comparisonIdentity(cases[0]),
      row: cases[0],
      subject: plan.packages[0],
    };
    const max = javaHeapMiB ?? 512;
    const runtime = max - 22;
    const flags = javaHeapMiB ? ["-Xmx" + javaHeapMiB + "m"] : [];
    for (const [sampleId, capacity] of [
      ["1", max],
      ["2", runtime],
    ]) {
      const trial = await prepareBatch(
        { scratch, plan, requests },
        { ...payload, sampleId },
        1536,
        ({ batch }) =>
          async (_, mode, timeout, stream) => {
            const args = (await readFile(batch.argumentFile, "utf8"))
              .split("\n")
              .map((line) => JSON.parse(line));
            expect(
              args.filter((arg) => /^-Xm[sx]|^-XX:\+Use.*GC/u.test(arg)),
            ).toEqual(flags);
            const spec = JSON.parse(await readFile(batch.requestPath, "utf8"));
            expect(spec.javaObservation).toBe(true);
            expect(spec.timingProgress.sampleId).toBe(sampleId);
            stream.accept({
              kind: "ready",
              javaVersion: jdk.version,
              owlapiVersion: payload.subject.version,
              maxHeapMiB: capacity,
            });
            for (const id of fixture) {
              stream.accept(observation(id, "first-use", { wallMs: 0 }));
              stream.accept(
                observation(id, "measured", {
                  wallMs: 0,
                  retainedHeapDeltaBytes: 13,
                }),
              );
            }
            await writeFile(
              batch.requestPath + ".42.jvm.json",
              JSON.stringify({
                ...spec.timingProgress,
                pid: 42,
                ...jdk,
                vmVersion: jdk.runtime,
                javaVmName,
                maxHeapBytes: max * 1024 ** 2,
                runtimeMaxBytes: runtime * 1024 ** 2,
                initialHeapBytes: 64 * 1024 ** 2,
                collector: "Serial",
                regionBytes: 0,
                disableExplicitGC: false,
                explicitGCInvokesConcurrent: false,
                options: flags,
              }),
              { flag: "wx" },
            );
            batch.onWorkerClose(42);
            return stream.accept({ kind: "sample", status: "completed" });
          },
      );
      await trial.launch();
      const retain = jest.fn();
      if (capacity === max) {
        await expect(trial.takeJava(retain)).rejects.toThrow();
        expect(retain).not.toHaveBeenCalled();
      } else {
        await expect(trial.takeJava(retain)).resolves.toMatchObject({
          collector: "Serial",
        });
        expect(retain.mock.calls[0][1].sampleId).toBe("2");
      }
    }
  },
  30000,
);

test("a separate source-file Java launch retains a complete standalone suite", async () => {
  const scratch = join(directory, "java trial");
  await mkdir(scratch);
  const { plan, cases, requests, subject } = await planBatchTrial(
    {
      test: "api.batch",
      fixture,
      source: "java-release",
      "java-home": scratch,
      "maven-directory": scratch,
      "syntax-count": "2",
      "import-closure-count": "2",
      warmups: "0",
      repetitions: "1",
    },
    scratch,
  );
  const request = {
    plan,
    cases,
    requests,
    scratch,
    directory,
    run: newRunId(),
  };
  let launches = 0;
  const host = testHost(() => null);
  const prepare =
    ({ batch }) =>
    async (payload, mode, timeout, stream) => {
      launches++;
      expect(batch.file).toBe("selected-java");
      expect(batch.options).toMatchObject({ killSignal: "SIGKILL" });
      expect(batch.maxBuffer).toBe(8 * 1024 * 1024);
      expect(mode).toBe("warm");
      expect(timeout).toBe(120000);
      expect(batch.args).toEqual(["@" + batch.argumentFile]);
      const args = (await readFile(batch.argumentFile, "utf8"))
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(args).toContain("-Xmx2048m");
      expect(args.at(-2)).toMatch(/BenchmarkPublicApiSurface\.java$/u);
      expect(args.at(-1)).toBe(batch.requestPath);
      const spec = JSON.parse(await readFile(batch.requestPath, "utf8"));
      expect(spec).toMatchObject({
        filterIds: fixture,
        warmupCount: 0,
        runCount: 1,
        timingProgress: {
          executionId: request.run,
          caseId: payload.caseId,
          sampleId: "1",
        },
      });
      expect(spec).not.toHaveProperty("sampleId");
      expect(spec.javaObservation).toBe(true);
      await writeFile(
        batch.requestPath + ".42.jvm.json",
        JSON.stringify({
          ...spec.timingProgress,
          pid: 42,
          ...jdk,
          vmVersion: jdk.runtime,
          javaVmName,
          maxHeapBytes: 2048 * 1024 ** 2,
          runtimeMaxBytes: 2048 * 1024 ** 2,
          initialHeapBytes: 64 * 1024 ** 2,
          collector: "G1",
          regionBytes: 1024 ** 2,
          disableExplicitGC: false,
          explicitGCInvokesConcurrent: false,
          options: ["-Xmx2048m"],
        }),
        { flag: "wx" },
      );
      batch.onWorkerClose(42);
      stream.accept({
        kind: "ready",
        javaVersion: "21",
        owlapiVersion: subject.identity.version,
        maxHeapMiB: 2048,
      });
      for (const id of fixture) {
        stream.accept(observation(id, "first-use", { wallMs: 0 }));
        stream.accept(
          observation(id, "measured", {
            wallMs: 0,
            retainedHeapDeltaBytes: 13,
          }),
        );
      }
      return {
        ...stream.accept({ kind: "sample", status: "completed" }),
        checkpoints: [],
      };
    };
  const path = await runVerifiedController(request, subject, () =>
    runInstalledProtocol(request, host, prepare),
  );
  expect(launches).toBe(1);
  const record = await readRun(path);
  const receipt = {
    run: request.run,
    digest: planDigest(plan, cases),
    sha256: record.end.sha256,
    ...JSON.parse(
      await readFile(join(directory, request.run + ".java-launch"), "utf8"),
    ),
  };
  const settings = { ...cases[0].definition };
  delete settings.workloadIds;
  const expected = { subject: subject.identity, settings };
  await expect(
    readBatchSuite(path, receipt, {
      ...expected,
      settings: { ...settings, fixtureSha256: "wrong" },
    }),
  ).rejects.toThrow("Different Java inputs");
  await expect(
    readBatchSuite(path, receipt, { ...expected, subject: {} }),
  ).rejects.toThrow("Different Java release");
  await expect(readBatchSuite(path, receipt, expected)).resolves.toMatchObject({
    javaVersion: "21",
    owlapiVersion: subject.identity.version,
    results: fixture.map((id) => ({
      id,
      verificationCount: 100,
      firstUseWallMs: 0,
      measurements: [{ wallMs: 0, retainedHeapDeltaBytes: 13 }],
      median: { wallMs: 0, retainedHeapDeltaBytes: 13 },
    })),
  });
  await expect(
    readBatchSuite(path, { ...receipt, jdk: { version: "22" } }),
  ).rejects.toThrow("Different JDK");
  expect(record.workers[0]).toMatchObject({
    status: "completed",
    phases: fixture.map((id) => ({
      id,
      measurements: [{ retainedHeapDeltaBytes: 13 }],
    })),
  });
}, 60000);
