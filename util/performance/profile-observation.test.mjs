import { jdk, profileJvmFiles } from "../../test/comparison-jvm-fixture.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { resolveComparisonMemory } from "../owlapi-reference/comparison-envelopes.mjs";
import { jest } from "@jest/globals";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { measureApplication } from "../owlapi-reference/profiling/webvowl-operations.mjs";
import { cpuSummary } from "../owlapi-reference/profiling/results.mjs";
import {
  profileObservation,
  verifyProfileObservation,
} from "./profile-observation.mjs";
import {
  profileManifest,
  profileTrace,
  verifyProfileFiles,
  verifyProfileTrace,
} from "./records.mjs";

// H1 is an independent shape and numeric oracle only. Do not write a run or
// give historical observations new subject, control or comparison credit.
const historical = JSON.parse(
  readFileSync(
    new URL(
      "../../docs/performance/ontology-load-and-webvowl-worker-profiles.json",
      import.meta.url,
    ),
    "utf8",
  ),
).cases.H1;
const binding = { run: "diagnostic", program: "a".repeat(64) };
const encode = (report) => Buffer.from(JSON.stringify(report) + "\n");
const load = { warmupCount: 2, timeoutMs: 120000 };
const java = { ...load, method: "jfr-method-trace", runCount: 17 };
const jfr = {
  ...historical.profile.java,
  // Synthetic launch evidence. H1 supplies only the independent numeric oracle.
  baseline: {
    caseId: "c".repeat(64),
    executionId: "e".repeat(64),
    commit: "a".repeat(40),
    warmMs: 48,
    axioms: 3704,
  },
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
  timeoutMs: load.timeoutMs,
  repetitionPolicy: "historical-baseline",
};

test("JFR windows remain ordered milliseconds with one aggregate pause", () => {
  const bytes = encode(jfr);
  const phase = profileObservation(java, binding, bytes);
  expect(phase.samples.map((row) => row.windowMs)).toEqual(jfr.windowsMs);
  expect(phase.samples[0]).toEqual({ windowMs: 63.1197 });
  expect(phase).toMatchObject({
    axioms: 3704,
    gcPauseMs: 3.7645,
    totalSamples: 139,
  });
  expect(JSON.stringify(phase)).not.toContain("java.util");
  verifyProfileTrace({ binding, phases: [phase] }, bytes);
  for (const change of [
    { windowsMs: jfr.windowsMs.slice(1) },
    { warmups: 1 },
    { gcPauseMs: -1 },
    { totalSamples: 140 },
    { status: "CHECKPOINT" },
  ])
    expect(() =>
      profileObservation(java, binding, encode({ ...jfr, ...change })),
    ).toThrow("Invalid private profile evidence");
});

test.each(["baseline", "comparisonMemory", "jvm"])(
  "a JFR report without %s cannot establish a current observation",
  (key) => {
    const report = { ...jfr };
    delete report[key];
    expect(() => profileObservation(java, binding, encode(report))).toThrow();
  },
);

const application = {
  operation: "open-owl-model",
  inputBytes: 602693,
  owlapi: "0.1.0-rc.3",
  compareView: true,
};
const open = {
  method: "webvowl-open",
  operation: application.operation,
  compareView: true,
  runCount: 4,
};

test("WebVOWL keeps preview, work and view with private per-open phases", () => {
  const report = historical.application.locked;
  const bytes = encode(report);
  const phase = profileObservation(open, binding, bytes, application);
  expect(phase).toMatchObject({
    operation: application.operation,
    inputBytes: 602693,
  });
  expect(phase.samples).toHaveLength(4);
  expect(phase.samples[0]).toEqual({
    totalMs: 973.883,
    previewMs: 951.2055,
    occurrences: 701,
    viewSha256:
      "781d2c8722828a72c479d5bb0b5ba3c71e6f7db678e5f6940d083b1847f8af1d",
  });
  const changed = JSON.parse(bytes.toString());
  changed.runs[0].phases["webvowl.owl-loading"]++;
  expect(() =>
    verifyProfileTrace({ binding, phases: [phase] }, encode(changed)),
  ).toThrow();
  for (const change of [{ inputBytes: 1 }, { owlapi: "SOURCE" }])
    expect(() =>
      profileObservation(open, binding, bytes, { ...application, ...change }),
    ).toThrow();
});

test.each([
  { previewMs: undefined },
  { previewMs: 0 },
  { previewMs: 1000 },
  { occurrences: 0 },
  { totalMs: 0, previewMs: 0 },
])("reject rehashed OWL comparison without preview work %j", (change) => {
  const report = JSON.parse(JSON.stringify(historical.application.locked));
  Object.assign(report.runs[0], change);
  const files = { report: encode(report) };
  expect(() =>
    profileObservation(open, binding, files.report, application),
  ).toThrow("Invalid private profile evidence");
  const { operation, inputBytes, owlapi } = report;
  const phase = {
    id: "load-profile",
    operation,
    inputBytes,
    samples: JSON.parse(files.report).runs.map(
      ({ phases, ...sample }) => sample,
    ),
  };
  const manifest = profileManifest(open.method, false, files);
  phase.trace = profileTrace(binding, phase, open.method, manifest);
  const worker = { binding, phases: [phase] };
  verifyProfileFiles(worker, files);
  const record = {
    plan: { packages: [{ version: owlapi }] },
    cases: [{ definition: open }],
    workers: [worker],
  };
  expect(() => verifyProfileObservation(record, files)).toThrow(
    "Invalid private profile evidence",
  );
});

test("OWL comparison consumes the preview before the final inspection", async () => {
  const directory = mkdtempSync(join(tmpdir(), "owlapi-preview-"));
  const path = import.meta.filename;
  const entry = { imports: [], document: { path, syntax: "turtle" } };
  const final = { inspection: { records: [4], occurrences: [5] } };
  let now = 0;
  const clock = jest.spyOn(performance, "now").mockImplementation(() => now);
  try {
    async function run(name, compareView, publish, canonical = false) {
      const output = join(directory, name);
      await measureApplication(
        { entry: canonical ? { ...entry, asset: path } : entry, compareView },
        output,
        async (_, resolver, hooks) => {
          now += 2;
          if (publish) await hooks.publishPreview({ inspection: publish });
          now += 3;
          return final;
        },
        application.owlapi,
      );
      const bytes = readFileSync(output);
      const operation = canonical ? "open-canonical-model" : "open-owl-model";
      const { samples } = profileObservation(
        { ...open, compareView, operation },
        binding,
        bytes,
        {
          ...application,
          compareView,
          operation,
          inputBytes: readFileSync(path).length,
        },
      );
      return samples[0];
    }
    await expect(run("missing", true)).rejects.toThrow(
      "No admitted inspection",
    );
    await expect(run("incomplete", true, {})).rejects.toThrow(
      "No admitted inspection",
    );
    await expect(
      run("empty", true, { records: [], occurrences: [] }),
    ).rejects.toThrow();
    expect(
      await run("comparison", true, { records: [1], occurrences: [2, 3] }),
    ).toEqual({
      previewMs: 2,
      totalMs: 5,
      occurrences: 2,
      viewSha256:
        "7b0dd71b55b2e66fb3a890d3a1ac99dacb6d9b854cdd2fbef1dcba717b94d6b7",
    });
    expect(await run("ordinary", false)).toEqual({
      totalMs: 5,
      occurrences: 1,
    });
    expect(await run("canonical", true, undefined, true)).toEqual({
      totalMs: 5,
      occurrences: 1,
      viewSha256: expect.any(String),
    });
  } finally {
    clock.mockRestore();
    rmSync(directory, { recursive: true });
  }
});

const asset = {
  ...application,
  operation: "open-canonical-model",
  compareView: false,
};
const cpu = {
  totalSamples: 1,
  excludedInspector: 0,
  families: { idle: 1 },
  self: { private: 1 },
  inclusive: { private: 1 },
};

test("instrumented opens do not invent preview times", () => {
  const { operation, inputBytes, owlapi } = asset;
  const runs = [5, 6, 7].map((totalMs) => ({
    totalMs,
    occurrences: 2,
    phases: {},
  }));
  const report = { operation, inputBytes, owlapi, runs, cpu };
  const definition = { ...open, operation, compareView: false, runCount: 3 };
  const phase = profileObservation(definition, binding, encode(report), asset);
  expect(phase.samples[0]).toEqual({ totalMs: 5, occurrences: 2 });
  delete report.cpu;
  expect(() =>
    profileObservation(definition, binding, encode(report), asset),
  ).toThrow();
});

test("reopen retains ordered pairs and one checked view", () => {
  const { operation, inputBytes, owlapi } = asset;
  const runs = [
    { open: 4, recover: 2 },
    { recover: 1, open: 3 },
    { open: 6, recover: 4 },
  ];
  const report = {
    operation,
    inputBytes,
    owlapi,
    runs,
    serializedEntryBytes: 321,
    viewSha256: "c".repeat(64),
  };
  const definition = {
    method: "webvowl-reopen",
    operation,
    compareView: false,
    runCount: 3,
  };
  const project = () =>
    profileObservation(definition, binding, encode(report), asset);
  expect(project()).toMatchObject({
    samples: runs,
    serializedEntryBytes: 321,
    viewSha256: report.viewSha256,
  });
  runs[1] = { open: 3, recover: 1 };
  expect(project).toThrow();
});

function stageFixture() {
  const definition = {
    ...load,
    method: "v8-stages",
    runCount: 1,
    selectionSha256: comparisonIdentity({ baseline: null, samples: 1 }),
  };
  const sample = {
    totalMs: 5,
    gcOverlapMs: 1,
    rootTransport: "stream",
    rssBytesAtLoadEnd: 8000000,
    cpuMicros: { user: 2091, system: 42 },
  };
  const document = "private-document";
  const iteration = {
    ...sample,
    phaseMs: { rdfxmlSyntax: 4, "manager/other": 1 },
    phaseCalls: { rdfxmlSyntax: 1 },
    documentMs: { [document]: 4 },
    stages: [{ phase: "rdfxmlSyntax", document, offsetMs: 1, durationMs: 4 }],
  };
  const closureSha256 = ["e".repeat(64)];
  const report = {
    ...cpu,
    warmups: 2,
    repetitions: 1,
    timeoutMs: load.timeoutMs,
    repetitionPolicy: "explicit",
    axioms: 10,
    moduleIdentity: {
      publicManager: true,
      parserHooks: "matched-actual-execution",
    },
    countersUnavailable: ["fullScans"],
    iterations: [iteration],
    closureSha256,
    control: {
      witness: { axioms: 10 },
      sourceTransport: "stream",
      networkAttempts: 0,
      repetitions: 1,
      closureSha256,
      closureScope: "final-iteration-only",
      closureWindow: "after-worker-measurement",
    },
  };
  return { definition, report, sample, iteration, document, closureSha256 };
}

test("rehashed profiles must match the admitted revision, source and repetition rule", () => {
  const { definition, report, closureSha256 } = stageFixture();
  const { moduleIdentity, countersUnavailable, iterations } = report;
  const originals = {
    stages: encode({
      ...cpu,
      moduleIdentity,
      countersUnavailable,
      iterations,
      closureSha256,
    }),
    control: encode({ closureSha256 }),
  };
  const code = jfr.baseline.commit;
  const signed = { source: "signed-source", commit: code };
  const packed = { source: "archive" };
  const native = { source: "java-release" };
  const baseline = { ...jfr.baseline, axioms: report.axioms };
  function rebind(subject, change) {
    const isJava = subject === native;
    const bound = isJava
      ? { ...binding, jdkSha256: comparisonIdentity(jdk), maxHeapMiB: 2048 }
      : binding;
    const row = {
      ...(isJava ? java : definition),
      selectionSha256: comparisonIdentity({
        baseline: isJava ? jfr.baseline : subject === packed ? null : baseline,
        samples: isJava ? null : 1,
      }),
    };
    const current = isJava ? jfr : report;
    const { trace, ...sealed } = profileObservation(
      row,
      bound,
      encode(current),
    );
    const files = {
      ...(isJava
        ? {
            jfr: Buffer.from("private JFR"),
            ...profileJvmFiles(bound, jfr.jvm),
          }
        : originals),
      report: encode({ ...current, ...change }),
    };
    const manifest = profileManifest(row.method, false, files);
    const receipt = profileTrace(bound, sealed, trace.purpose, manifest);
    const worker = { binding: bound, phases: [{ ...sealed, trace: receipt }] };
    verifyProfileFiles(worker, files);
    const record = {
      plan: { code, packages: [subject] },
      cases: [{ definition: row }],
      workers: [worker],
    };
    return () => verifyProfileObservation(record, files);
  }
  rebind(native, {})();
  rebind(packed, {})();
  rebind(signed, { baseline })();
  for (const [subject, change] of [
    [signed, {}],
    [signed, { baseline: { ...baseline, caseId: "a".repeat(64) } }],
    [signed, { baseline: { ...baseline, executionId: "b".repeat(64) } }],
    [signed, { baseline: { ...baseline, warmMs: 49 } }],
    [signed, { baseline: { ...baseline, sourceTransport: "stream" } }],
    [signed, { baseline: { ...baseline, commit: "b".repeat(40) } }],
    [signed, { baseline, repetitionPolicy: "historical-baseline" }],
    [signed, { baseline, repetitionPolicy: "bounded-packed-default" }],
    [{ ...signed, commit: "b".repeat(40) }, { baseline }],
    [packed, { baseline }],
    [packed, { repetitionPolicy: "bounded-packed-default" }],
    [packed, { repetitionPolicy: "historical-baseline" }],
    // 48 and 49 ms both derive 17 windows. An explicit 17 also fits.
    [native, { baseline: { ...jfr.baseline, warmMs: 49 } }],
    [native, { repetitionPolicy: "explicit" }],
    [native, { baseline: { ...jfr.baseline, warmMs: 65 } }],
    [native, { repetitionPolicy: "bounded-packed-default" }],
  ])
    expect(rebind(subject, change)).toThrow("Invalid private profile evidence");
});

test("packed default and explicit four loads have distinct identities", () => {
  const { definition, report, iteration } = stageFixture();
  const admitted = { plan: { packages: [{ source: "archive" }] } };
  definition.runCount = report.repetitions = report.control.repetitions = 4;
  report.iterations = Array(4).fill(iteration);
  const observe = () =>
    profileObservation(definition, binding, encode(report), admitted);
  for (const samples of [null, 4]) {
    definition.selectionSha256 = comparisonIdentity({
      baseline: null,
      samples,
    });
    report.repetitionPolicy = samples ? "explicit" : "bounded-packed-default";
    expect(observe().samples).toHaveLength(4);
    report.repetitionPolicy = samples ? "bounded-packed-default" : "explicit";
    expect(observe).toThrow("Invalid private profile evidence");
  }
});

test("V8 keeps stage and control evidence private and preserves CPU units", () => {
  const { definition, report, sample, iteration, document, closureSha256 } =
    stageFixture();
  const project = () => profileObservation(definition, binding, encode(report));
  const phase = project();
  expect(phase.axioms).toBe(10);
  expect(phase.samples).toEqual([sample]);
  expect(JSON.stringify(phase)).not.toContain(document);
  verifyProfileTrace({ binding, phases: [phase] }, encode(report));
  const files = {
    stages: encode({
      moduleIdentity: report.moduleIdentity,
      countersUnavailable: report.countersUnavailable,
      iterations: report.iterations,
      ...cpu,
      closureSha256,
    }),
    control: encode({ closureSha256 }),
  };
  // Keep the worker's original field order in the compact report.
  const bytes = encode({
    warmups: 2,
    repetitions: 1,
    timeoutMs: load.timeoutMs,
    repetitionPolicy: "explicit",
    axioms: 10,
    ...JSON.parse(files.stages),
    control: report.control,
  });
  const projectFiles = () =>
    profileObservation(definition, binding, bytes, {}, files);
  expect(projectFiles().samples).toEqual([sample]);
  for (const role of ["stages", "control"]) {
    const original = files[role];
    files[role] = encode({});
    expect(projectFiles).toThrow();
    files[role] = original;
  }
  iteration.stages[0].durationMs = -1;
  expect(project).toThrow();
  iteration.stages[0].durationMs = 4;
  report.control.closureSha256 = ["b".repeat(64)];
  expect(project).toThrow();
});

test.each([
  [1, true],
  [0.901, true],
  [1.099, true],
  [0.899, false],
  [1.101, false],
  [0, false],
])("V8 exclusive phases with %s ms of manager time", (manager, valid) => {
  const { definition, report, iteration, document, closureSha256 } =
    stageFixture();
  // A two-ms nested span splits the four-ms syntax span. The raw spans
  // therefore cover six ms in a five-ms load with one ms of manager time.
  iteration.stages.push({
    phase: "parse",
    document,
    offsetMs: 2,
    durationMs: 2,
  });
  iteration.phaseCalls.parse = 1;
  iteration.phaseMs = { rdfxmlSyntax: 2, parse: 2, "manager/other": 1 };
  const { trace, ...sealed } = profileObservation(
    definition,
    binding,
    encode(report),
  );
  iteration.phaseMs["manager/other"] = manager;
  const { moduleIdentity, countersUnavailable, iterations } = report;
  const stages = {
    ...cpu,
    moduleIdentity,
    countersUnavailable,
    iterations,
    closureSha256,
  };
  const files = {
    report: encode(report),
    stages: encode(stages),
    control: encode({ closureSha256 }),
  };
  // Rebind both originals. Integrity alone cannot prove their phase totals.
  const manifest = profileManifest(definition.method, false, files);
  const receipt = profileTrace(binding, sealed, trace.purpose, manifest);
  const worker = { binding, phases: [{ ...sealed, trace: receipt }] };
  verifyProfileFiles(worker, files);
  const record = {
    plan: { packages: [{ source: "archive" }] },
    cases: [{ definition }],
    workers: [worker],
  };
  const project = () => verifyProfileObservation(record, files);
  const summarize = () => cpuSummary(JSON.parse(files.report));
  if (valid) {
    project();
    expect(summarize().iterations[0].totalMs).toBe(5);
  } else {
    expect(project).toThrow("Invalid private profile evidence");
    expect(summarize).toThrow();
  }
});

test("malformed evidence cannot echo private text or override a reading", () => {
  for (const text of [
    '{"private":',
    '{"totalSamples":0,' + JSON.stringify(jfr).slice(1),
  ])
    expect(() => profileObservation(java, binding, Buffer.from(text))).toThrow(
      /^Invalid private profile evidence$/u,
    );
});

test("replay checks both V8 budgets even after rebinding all receipts", () => {
  const { definition, report, closureSha256 } = stageFixture();
  const loaderOptions = {
    maxInputBytes: 67108864,
    maxExpandedXmlBytes: 67108864,
  };
  definition.load = { ...definition.load, loaderOptions };
  const { moduleIdentity, countersUnavailable, iterations } = report;
  const stages = encode({
    ...cpu,
    moduleIdentity,
    countersUnavailable,
    iterations,
    closureSha256,
  });
  report.documentLimits = { ...loaderOptions };
  report.control.documentLimits = { ...loaderOptions };
  const { trace, ...sealed } = profileObservation(
    definition,
    binding,
    encode(report),
  );
  function replay() {
    const files = {
      report: encode(report),
      stages,
      control: encode({ closureSha256 }),
    };
    const observation = {
      ...sealed,
      controlSha256: comparisonIdentity(report.control),
    };
    const manifest = profileManifest(definition.method, false, files);
    const receipt = profileTrace(binding, observation, trace.purpose, manifest);
    const worker = { binding, phases: [{ ...observation, trace: receipt }] };
    verifyProfileFiles(worker, files);
    const record = {
      plan: { packages: [{ source: "archive" }] },
      cases: [{ definition }],
      workers: [worker],
    };
    return () => verifyProfileObservation(record, files);
  }
  replay()();
  for (const slot of [report, report.control]) {
    slot.documentLimits.maxInputBytes = 1;
    expect(replay()).toThrow("Invalid private profile evidence");
    delete slot.documentLimits;
    expect(replay()).toThrow("Invalid private profile evidence");
    slot.documentLimits = { ...loaderOptions };
  }
});
