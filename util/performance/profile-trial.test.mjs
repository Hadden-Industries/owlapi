import { jdk, profileJvmFiles } from "../../test/comparison-jvm-fixture.mjs";
import { resolveComparisonMemory } from "../owlapi-reference/comparison-envelopes.mjs";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { appendObservedWorker } from "./runner.mjs";
import { batchBinding } from "./batch-progress.mjs";
import { benchmarkPolicy } from "./plan.mjs";
import { verifyProfileObservation } from "./profile-observation.mjs";
import { runProfileTrial, verifyProfileFiles } from "./profile-trial.mjs";
import {
  commitPreparedRun,
  planDigest,
  readRun,
  recoverRuns,
} from "./records.mjs";

let directory;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "owlapi-profile-"));
});
afterEach(() => rmSync(directory, { recursive: true }));

// Numerical fixtures only. No installed package or JVM is launched.
const historical = JSON.parse(
  readFileSync(
    new URL(
      "../../docs/performance/ontology-load-and-webvowl-worker-profiles.json",
      import.meta.url,
    ),
    "utf8",
  ),
).cases.H1;

async function example(java = true, source = "webvowl-installed", ms = 10000) {
  const engine = java ? "java" : "javascript";
  const subject = java
    ? {
        source: "java-release",
        version: "5.5.1.2024-09-07T21:41:32Z",
        lockSha256: sha256("lock"),
        orderedIdentity: sha256("ordered classpath"),
        jars: 64,
        jdkSha256: comparisonIdentity(jdk),
        maxHeapMiB: 2048,
      }
    : {
        source,
        name: "@hadden-industries/owlapi",
        version: "0.1.0-rc.3",
        installed: sha256("installed"),
        ...(source === "signed-source"
          ? {
              commit: "a".repeat(40),
              tree: "b".repeat(40),
              sourceSha256: sha256("source"),
              sourceNode: "22.10.0",
              node: "26.15.1",
              packageLockSha256: sha256("lock"),
              developmentPinsSha256: sha256("dev"),
              patches: [],
              dependencies: [],
            }
          : source === "archive"
            ? { archive: sha256("archive"), dependencies: [] }
            : {
                lockSha256: sha256("workspace-lock"),
                integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
              }),
      };
  const environment = {
    platform: "win32",
    release: "11",
    arch: "x64",
    cpu: "CPU",
    runtime: "v26.15.1",
    heapMiB: 2048,
    jobMiB: 4096,
    affinity: "all",
    power: "balanced",
    qos: "power-throttling-control/state=0/0",
    compileCache: false,
  };
  const run = {
    t: "run",
    run: "20261224T181500Z-123456ab",
    campaign: null,
    follows: null,
    share: 1,
    attempt: 1,
    control: false,
    package: 1,
    environment,
    subject: comparisonIdentity(subject),
  };
  const plan = {
    t: "plan",
    schema: 3,
    envelope: "standard",
    mode: "standalone",
    engine,
    protocol: "load-profile/2",
    packages: [subject],
    code: "a".repeat(40),
    harness: sha256("harness"),
    rounds: 1,
    shares: 1,
    ...(await benchmarkPolicy()),
  };
  const application = {
    applicationSha256: sha256("application"),
    operation: "open-owl-model",
    compareView: true,
  };
  const baseline = {
    caseId: "c".repeat(64),
    executionId: "e".repeat(64),
    commit: "a".repeat(40),
    warmMs: 48,
    axioms: 3704,
  };
  const row = {
    t: "case",
    n: 1,
    share: 1,
    definition: {
      engine,
      method: java ? "jfr-method-trace" : "webvowl-open",
      producerSha256: sha256("instrumentation"),
      ...(java && {
        selectionSha256: comparisonIdentity({ baseline, samples: null }),
      }),
      clock: java ? "jfr-duration" : "performance.now",
      warmupCount: java ? 2 : 0,
      runCount: java ? 17 : 4,
      releaseEligible: false,
      timeoutMs: 120000,
      ...(!java && { node: environment.runtime, gc: true, ...application }),
      load: {
        t: "case",
        n: 1,
        share: 1,
        fixture: "goodrelations",

        metric: "ontology.load",
        input: sha256("source"),
        ...(java
          ? { sourceTransport: "file-stream" }
          : {
              profile: "normative-v1",
              parsingMode: "preserve",
              sourceTransport: "lazy-stream",
              loaderOptions: {
                remoteImports: false,
                missingImportHandling: "diagnostic",
              },
            }),
      },
    },
  };
  const cases = [row];
  const binding = batchBinding({
    executionId: run.run,
    row,
    subject,
    nodeHeapMiB: 2048,
  });
  const report = java
    ? {
        ...historical.profile.java,
        // Synthetic launch evidence. H1 supplies only the independent numeric oracle.
        baseline,
        comparisonMemory: await resolveComparisonMemory(
          {},
          { memoryBudgetMiB: 4096, nodeHeapMiB: 2048, javaHeapMiB: 2048 },
          ["goodrelations"],
        ),
        jvm: {
          maxHeapBytes: 2048 * 1024 ** 2,
          initialHeapBytes: 128 * 1024 ** 2,
          collector: "G1",
          regionBytes: 1024 ** 2,
          disableExplicitGC: false,
          explicitGCInvokesConcurrent: false,
        },
        timeoutMs: 120000,
        repetitionPolicy: "historical-baseline",
      }
    : source === "signed-source"
      ? historical.application.source
      : historical.application.locked;
  const files = {
    report: Buffer.from(JSON.stringify(report) + "\n"),
    ...(java
      ? {
          jfr: Buffer.from("private JFR"),
          ...profileJvmFiles(binding, report.jvm),
        }
      : { heap: Buffer.from("private heap") }),
  };
  const sample = { status: "completed", binding, files };
  const start = Date.UTC(2026, 11, 24, 18, 15, 1);
  const events = [];
  const ports = {
    appendObservedWorker,
    admitted: java
      ? { heap: false }
      : {
          ...application,
          heap: true,
          inputBytes: 602693,
          owlapi: report.owlapi,
        },
    verify: () => events.push("verify"),
    launch() {
      events.push("launch");
      return sample;
    },
    async observeWindow(launch, onFailure) {
      const window = { start, ms, finish: start + ms };
      try {
        return { ...window, sample: await launch() };
      } catch (error) {
        return { ...window, ...onFailure(error) };
      }
    },
    retain(receipt, originals) {
      events.push("retain");
      expect(receipt.purpose).toEqual(row.definition.method);
      return originals;
    },
  };
  const host = {
    environment,
    outside(from, to) {
      expect([from, to]).toEqual([start, start + ms]);
      events.push("outside");
      if (ports.interrupt) throw ports.interrupt;
      return [1, 2, 100];
    },
  };
  const invoke = () =>
    runProfileTrial({ plan, cases, run, directory }, host, ports);
  async function replay() {
    const prepared = await invoke();
    const owner = { run: run.run, plan: planDigest(plan, cases) };
    const path = commitPreparedRun(directory, owner, prepared);
    expect(readFileSync(path, "utf8")).not.toMatch(/private (JFR|heap|path)/u);
    const record = await readRun(path);
    if (record.workers[0].status === "completed")
      verifyProfileObservation(record, sample.files);
    return record.workers[0];
  }
  return { invoke, replay, ports, sample, events, row };
}

test.each([true, false])(
  "bind native files and hand off once, Java=%s",
  async (java) => {
    const { replay, sample, events } = await example(java);
    const worker = await replay();
    expect(events).toEqual(["verify", "launch", "verify", "retain", "outside"]);
    expect(worker.status).toBe("completed");
    const [first] = worker.phases[0].samples;
    if (java) expect(first.windowMs).toBe(63.1197);
    else expect(first.occurrences).toBe(701);
    verifyProfileFiles(worker, sample.files, !java);
    for (const role of Object.keys(sample.files))
      expect(() =>
        verifyProfileFiles(
          worker,
          { ...sample.files, [role]: Buffer.from("changed") },
          !java,
        ),
      ).toThrow();
  },
);

test("JFR worker and recording reader have separate deadlines", async () => {
  const { replay } = await example(true, undefined, 70000 + 70000);
  expect(await replay()).toMatchObject({ status: "completed", ms: 140000 });
});

test("a native timeout gives no report or samples", async () => {
  const { replay, ports, events } = await example(true, undefined, 120001);
  ports.launch = () => {
    throw Object.assign(Error("deadline"), {
      workerStarted: true,
      code: "ABORT_ERR",
    });
  };
  const worker = await replay();
  expect(worker).toMatchObject({ status: "refused", reason: "timeout" });
  expect(worker).not.toHaveProperty("phases");
  expect(events).not.toContain("retain");
});

test("a single application worker still has one deadline", async () => {
  const { replay } = await example(false, undefined, 120001);
  expect(await replay()).toMatchObject({
    status: "failed",
    reason: "timeout",
    phases: [],
  });
});

test("reject a foreign baseline before retaining a JFR report", async () => {
  const { replay, sample, events } = await example();
  const report = JSON.parse(sample.files.report);
  report.baseline.commit = "b".repeat(40);
  sample.files.report = Buffer.from(JSON.stringify(report));
  expect(await replay()).toMatchObject({
    status: "failed",
    reason: "consumption",
  });
  expect(events).not.toContain("retain");
});

test("a derived count cannot be relabelled explicit at admission", async () => {
  const { replay, sample, events } = await example();
  const report = JSON.parse(sample.files.report);
  report.repetitionPolicy = "explicit";
  sample.files.report = Buffer.from(JSON.stringify(report));
  expect(await replay()).toMatchObject({
    status: "failed",
    reason: "consumption",
  });
  expect(events).not.toContain("retain");
});

test("reject a changed JVM receipt during live retention", async () => {
  const { invoke, ports, sample } = await example();
  ports.retain = () => ({
    ...sample.files,
    jvm: Buffer.concat([sample.files.jvm, Buffer.from(" ")]),
  });
  await expect(invoke()).rejects.toThrow("Private trace mismatch");
});

test("reject missing JFR without claiming an observation", async () => {
  const { replay, sample } = await example();
  delete sample.files.jfr;
  expect(await replay()).toMatchObject({
    status: "failed",
    reason: "consumption",
    phases: [],
  });
});

test("refuse a foreign worker without retaining its bytes", async () => {
  const { replay, sample, events } = await example();
  sample.binding.run = "other";
  expect(await replay()).toMatchObject({
    status: "refused",
    reason: "binding",
  });
  expect(events).not.toContain("retain");
});

test("a failed launch carries no invented interval", async () => {
  const { replay, ports, events } = await example();
  ports.launch = () => {
    throw Object.assign(Error("private path"), { workerStarted: false });
  };
  const worker = await replay();
  expect(worker).toMatchObject({ status: "refused", reason: "launch" });
  expect(worker).not.toHaveProperty("start");
  expect(events).not.toContain("outside");
});

test("retention mismatch prevents handoff and leaves a recoverable prefix", async () => {
  const { invoke, ports } = await example();
  ports.retain = (_, files) => ({ ...files, jfr: Buffer.from("foreign") });
  await expect(invoke()).rejects.toThrow("Private trace mismatch");
  const [path] = await recoverRuns(directory);
  const replay = await readRun(path);
  expect(replay.end.state).toBe("interrupted");
  expect(replay.workers).toHaveLength(0);
});

test("retain the packed control and report without leaking document names", async () => {
  // Instrumented worker and witness each fit their 132 s deadline.
  const { replay, sample, ports, row } = await example(
    false,
    "archive",
    70000 + 70000,
  );
  const definition = row.definition;
  delete definition.applicationSha256;
  delete definition.operation;
  delete definition.compareView;
  Object.assign(definition, {
    method: "v8-stages",
    selectionSha256: comparisonIdentity({ baseline: null, samples: 1 }),
    load: {
      ...definition.load,
      parsingMode: "compatible",
      loaderOptions: { remoteImports: false, missingImportHandling: "throw" },
    },
    timeoutMs: 132000,
    witnessOutputBytes: 1048576,
    warmupCount: 2,
    runCount: 1,
  });
  sample.binding.program = comparisonIdentity(row);
  ports.admitted = { heap: false };
  const closureSha256 = [sha256("closure")];
  const report = {
    totalSamples: 1,
    families: { idle: 1 },
    self: {},
    inclusive: {},
    excludedInspector: 0,
    warmups: 2,
    repetitions: 1,
    timeoutMs: 132000,
    repetitionPolicy: "explicit",
    axioms: 10,
    moduleIdentity: {
      publicManager: true,
      parserHooks: "matched-actual-execution",
    },
    countersUnavailable: [],
    iterations: [
      {
        totalMs: 5,
        gcOverlapMs: 1,
        rootTransport: "stream",
        rssBytesAtLoadEnd: 8000000,
        cpuMicros: { user: 2091, system: 42 },
        phaseMs: { rdfxmlSyntax: 4, "manager/other": 1 },
        phaseCalls: { rdfxmlSyntax: 1 },
        documentMs: { "private path": 4 },
        stages: [{ phase: "rdfxmlSyntax", offsetMs: 1, durationMs: 4 }],
      },
    ],
    closureSha256,
    closureMaxOutputBytes: 2097152,
    control: {
      witness: { axioms: 10 },
      sourceTransport: "stream",
      networkAttempts: 0,
      repetitions: 1,
      closureSha256,
      closureMaxOutputBytes: 2097152,
      closureScope: "final-iteration-only",
      closureWindow: "after-worker-measurement",
    },
  };
  const stages = { ...report };
  for (const key of [
    "warmups",
    "repetitions",
    "timeoutMs",
    "repetitionPolicy",
    "axioms",
    "control",
  ])
    delete stages[key];
  sample.files = {
    report: Buffer.from(JSON.stringify(report)),
    stages: Buffer.from(JSON.stringify(stages) + "\n"),
    control: Buffer.from(
      JSON.stringify({ closureSha256, closureMaxOutputBytes: 2097152 }) + "\n",
    ),
  };
  const worker = await replay();
  expect(worker).toMatchObject({ status: "completed", ms: 140000 });
  verifyProfileFiles(worker, sample.files);
  for (const role of ["stages", "control"]) {
    const changed = { ...sample.files };
    delete changed[role];
    expect(() => verifyProfileFiles(worker, changed)).toThrow();
  }
  expect(worker.phases[0].controlSha256).toBe(
    comparisonIdentity(report.control),
  );
});

test("interruption during activity polling preserves the flushed observation", async () => {
  const { invoke, ports, sample } = await example();
  // A verified failure is final even when polling cannot finish.
  ports.launch = () => ({
    status: "failed",
    binding: sample.binding,
    reason: "timeout",
  });
  const hostFailure = Error("interrupted");
  ports.interrupt = hostFailure;
  await expect(invoke()).rejects.toThrow("interrupted");
  const [path] = await recoverRuns(directory);
  const replay = await readRun(path);
  expect(replay.end.state).toBe("interrupted");
  expect(replay.workers[0]).toMatchObject({
    status: "failed",
    reason: "timeout",
    outside: null,
    phases: [],
  });
});

test("verify the signed application tag and reject a registry substitution before launch", async () => {
  const signed = await example(false, "signed-source");
  expect((await signed.replay()).status).toBe("completed");
  const locked = await example(false);
  locked.ports.admitted.owlapi = "SOURCE";
  await expect(locked.invoke()).rejects.toThrow();
  expect(locked.events).toEqual([]);
});

test("diagnostic profile refuses failed verification before launch", async () => {
  const { ports, events, invoke } = await example();
  ports.verify = () => false;
  await expect(invoke()).rejects.toThrow("Profile admission refused");
  expect(events).toEqual([]);
});
