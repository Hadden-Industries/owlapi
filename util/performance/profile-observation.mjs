import { isDeepStrictEqual } from "node:util";
import { checkedDocumentLimits } from "../owlapi-reference/comparison-clock.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  exclusivePhasesAgree,
  profileRepetitions,
  profileRepetitionPolicy,
  validOpenWork,
} from "../owlapi-reference/profiling/results.mjs";
import { profileSelectionDigest, profileTrace } from "./records.mjs";
import { validateJavaSettings } from "../owlapi-reference/comparison-java-observation.mjs";
import { assertComparisonMemory } from "../owlapi-reference/comparison-envelopes.mjs";

function requireEvidence(ok) {
  if (!ok) throw Error("Invalid private profile evidence");
}

const count = (n) => Number.isSafeInteger(n) && n >= 0;
const duration = (n) => Number.isFinite(n) && n >= 0;
const digest = (s) => typeof s === "string" && /^[a-f0-9]{64}$/u.test(s);
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function fields(value, required, optional = []) {
  requireEvidence(
    object(value) &&
      required.every((key) => Object.hasOwn(value, key)) &&
      Object.keys(value).every(
        (key) => required.includes(key) || optional.includes(key),
      ),
  );
}

function values(map, valid) {
  requireEvidence(object(map) && Object.values(map).every(valid));
}

const attribution = ["totalSamples", "families", "self", "inclusive"];

function checkAttribution(report) {
  const { totalSamples, families, self, inclusive } = report;
  requireEvidence(count(totalSamples) && totalSamples > 0);
  for (const map of [families, self, inclusive])
    values(map, (n) => count(n) && n <= totalSamples);
  requireEvidence(
    Object.values(families).reduce((sum, n) => sum + n, 0) === totalSamples,
  );
}

// Stage intervals can nest. Do not sum durations or turn them into independent
// loads. Preserve the exclusive breakdown and original spans in the trace.
function stageSample(iteration, transport) {
  fields(iteration, [
    "totalMs",
    "phaseMs",
    "phaseCalls",
    "documentMs",
    "stages",
    "rootTransport",
    "cpuMicros",
    "rssBytesAtLoadEnd",
    "gcOverlapMs",
  ]);
  const {
    totalMs,
    phaseMs,
    phaseCalls,
    documentMs,
    stages,
    rootTransport,
    cpuMicros,
    rssBytesAtLoadEnd,
    gcOverlapMs,
  } = iteration;
  fields(cpuMicros, ["user", "system"]);
  values(cpuMicros, count);
  values(phaseMs, duration);
  values(documentMs, duration);
  values(phaseCalls, count);
  requireEvidence(
    duration(totalMs) &&
      exclusivePhasesAgree(phaseMs, totalMs) &&
      duration(gcOverlapMs) &&
      gcOverlapMs <= totalMs &&
      rootTransport === transport &&
      count(rssBytesAtLoadEnd) &&
      rssBytesAtLoadEnd > 0 &&
      Array.isArray(stages) &&
      stages.length,
  );
  for (const stage of stages) {
    fields(stage, ["phase", "offsetMs", "durationMs"], ["document", "graph"]);
    requireEvidence(
      typeof stage.phase === "string" &&
        phaseCalls[stage.phase] > 0 &&
        duration(stage.offsetMs) &&
        duration(stage.durationMs) &&
        stage.offsetMs + stage.durationMs <= totalMs + 1e-6,
    );
  }
  return { totalMs, gcOverlapMs, cpuMicros, rssBytesAtLoadEnd, rootTransport };
}

function loadObservation(definition, report, files, plan) {
  const { warmupCount, runCount, timeoutMs, method } = definition;
  const shared = [
    "warmups",
    "repetitions",
    "timeoutMs",
    "repetitionPolicy",
    "axioms",
    ...attribution,
  ];
  requireEvidence(
    report.warmups === warmupCount &&
      report.repetitions === runCount &&
      report.timeoutMs === timeoutMs &&
      count(report.axioms) &&
      ["explicit", "bounded-packed-default", "historical-baseline"].includes(
        report.repetitionPolicy,
      ),
  );
  if (Object.hasOwn(report, "baseline")) {
    const { baseline } = report;
    fields(
      baseline,
      ["caseId", "executionId", "warmMs", "axioms", "commit"],
      method === "v8-stages" ? ["sourceTransport"] : [],
    );
    requireEvidence(
      digest(baseline.caseId) &&
        digest(baseline.executionId) &&
        typeof baseline.commit === "string" &&
        /^[a-f0-9]{40}$/u.test(baseline.commit) &&
        duration(baseline.warmMs) &&
        baseline.warmMs > 0 &&
        baseline.axioms === report.axioms,
    );
    shared.push("baseline");
  }
  // A raw worker report cannot establish the subject or measured revision.
  // Both admission and replay supply the independently bound run plan.
  if (plan) {
    const [subject] = plan.packages;
    const packed = subject.source === "archive";
    const java = method === "jfr-method-trace";
    const explicit =
      report.repetitionPolicy === "explicit" ? runCount : undefined;
    const warmMs = report.baseline?.warmMs;
    requireEvidence(
      (java
        ? subject.source === "java-release"
        : packed ||
          (subject.source === "signed-source" &&
            subject.commit === plan.code)) &&
        (packed
          ? !Object.hasOwn(report, "baseline")
          : report.baseline && report.baseline.commit === plan.code) &&
        definition.selectionSha256 ===
          profileSelectionDigest({
            baseline: report.baseline,
            samples: explicit,
          }) &&
        report.repetitionPolicy === profileRepetitionPolicy(warmMs, explicit) &&
        runCount === profileRepetitions(warmMs, explicit),
    );
  }
  checkAttribution(report);
  const { totalSamples, windowsMs, gcPauseMs, iterations, control } = report;
  if (method === "jfr-method-trace") {
    requireEvidence(Object.hasOwn(report, "baseline"));
    const { mode, protocol, limits } = assertComparisonMemory(
      report.comparisonMemory,
    );
    requireEvidence(
      mode === "diagnostic" &&
        protocol === "ontology" &&
        limits.windowsJobMiB === 4096 &&
        limits.nodeHeapMiB === 2048 &&
        limits.javaHeapMiB === 2048 &&
        limits.javaInitialHeapMiB === null &&
        limits.javaCollector === null,
    );
    validateJavaSettings(report.jvm, { javaHeapMiB: limits.javaHeapMiB });
    shared.push("comparisonMemory", "jvm");
    fields(report, [...shared, "windowsMs", "gcPauseMs"]);
    requireEvidence(
      Array.isArray(windowsMs) &&
        windowsMs.length === runCount &&
        windowsMs.every(duration) &&
        duration(gcPauseMs),
    );
    // ReadLoadRecording's nanoseconds have already been converted by javaSummary.
    return {
      samples: windowsMs.map((windowMs) => ({ windowMs })),
      axioms: report.axioms,
      gcPauseMs,
      totalSamples,
    };
  }
  requireEvidence(method === "v8-stages");
  fields(
    report,
    [
      ...shared,
      "moduleIdentity",
      "countersUnavailable",
      "excludedInspector",
      "iterations",
      "closureSha256",
      "control",
    ],
    ["closureMaxOutputBytes", "documentLimits"],
  );
  checkedDocumentLimits(report, definition.load?.loaderOptions);
  checkedDocumentLimits(control, definition.load?.loaderOptions);
  const { moduleIdentity, closureSha256 } = report;
  if (files) {
    // profileLoad decorates the raw instrumented reply and the witness-only
    // closure. Bind exactly those original worker files to the projection.
    const expected = { ...report };
    for (const key of [
      "warmups",
      "repetitions",
      "timeoutMs",
      "repetitionPolicy",
      "axioms",
      "control",
      "baseline",
      "documentLimits",
    ])
      delete expected[key];
    const closure = {
      closureSha256,
      ...(Object.hasOwn(report, "closureMaxOutputBytes") && {
        closureMaxOutputBytes: report.closureMaxOutputBytes,
      }),
    };
    for (const [role, value] of [
      ["stages", expected],
      ["control", closure],
    ]) {
      // Match the original compact JSON and newline written by js-stages.
      requireEvidence(
        Buffer.isBuffer(files[role]) &&
          files[role].equals(Buffer.from(JSON.stringify(value) + "\n")),
      );
    }
  }
  fields(moduleIdentity, ["publicManager", "parserHooks"]);
  fields(
    control,
    [
      "closureScope",
      "closureWindow",
      "repetitions",
      "networkAttempts",
      "witness",
      "closureSha256",
      "sourceTransport",
    ],
    ["closureMaxOutputBytes", "documentLimits"],
  );
  requireEvidence(
    Array.isArray(report.countersUnavailable) &&
      report.countersUnavailable.every((key) => typeof key === "string") &&
      moduleIdentity.publicManager === true &&
      moduleIdentity.parserHooks === "matched-actual-execution" &&
      count(report.excludedInspector) &&
      Array.isArray(iterations) &&
      iterations.length === runCount &&
      Array.isArray(closureSha256) &&
      closureSha256.length &&
      closureSha256.every(digest),
  );
  // profileLoad owns the witness-only control and closure comparison. Bind
  // its verified result, including the scope, without repeating serialization.
  const closureSetSha256 = comparisonIdentity(closureSha256);
  requireEvidence(
    (definition.witnessOutputBytes === undefined
      ? report.closureMaxOutputBytes === undefined
      : report.closureMaxOutputBytes === "unlimited" ||
        (count(report.closureMaxOutputBytes) &&
          report.closureMaxOutputBytes >= definition.witnessOutputBytes)) &&
      control.closureScope === "final-iteration-only" &&
      control.closureWindow === "after-worker-measurement" &&
      control.repetitions === runCount &&
      control.networkAttempts === 0 &&
      control.witness.axioms === report.axioms &&
      control.closureMaxOutputBytes === report.closureMaxOutputBytes &&
      comparisonIdentity(control.closureSha256) === closureSetSha256 &&
      ["stream", "string"].includes(control.sourceTransport) &&
      (report.baseline?.sourceTransport === undefined ||
        report.baseline.sourceTransport === control.sourceTransport),
  );
  return {
    samples: iterations.map((row) => stageSample(row, control.sourceTransport)),
    axioms: report.axioms,
    totalSamples,
    closureSetSha256,
    controlSha256: comparisonIdentity(control),
  };
}

function applicationObservation(definition, report, admitted) {
  const { runs, operation, inputBytes, owlapi } = report;
  const shared = ["operation", "inputBytes", "owlapi", "runs"];
  const canonical = operation === "open-canonical-model";
  requireEvidence(
    (canonical || operation === "open-owl-model") &&
      operation === admitted.operation &&
      operation === definition.operation &&
      admitted.compareView === definition.compareView &&
      count(inputBytes) &&
      inputBytes > 0 &&
      inputBytes === admitted.inputBytes &&
      typeof owlapi === "string" &&
      owlapi === admitted.owlapi &&
      Array.isArray(runs) &&
      runs.length === definition.runCount,
  );
  if (definition.method === "webvowl-reopen") {
    fields(report, [...shared, "serializedEntryBytes", "viewSha256"]);
    const { serializedEntryBytes, viewSha256 } = report;
    requireEvidence(
      canonical &&
        digest(viewSha256) &&
        count(serializedEntryBytes) &&
        serializedEntryBytes > 0,
    );
    runs.forEach((row, i) => {
      fields(row, ["open", "recover"]);
      requireEvidence(
        Object.keys(row)[0] === (i % 2 ? "recover" : "open") &&
          duration(row.open) &&
          duration(row.recover),
      );
    });
    return {
      operation,
      inputBytes,
      samples: runs,
      serializedEntryBytes,
      viewSha256,
    };
  }
  fields(report, shared, ["cpu"]);
  requireEvidence(
    typeof admitted.compareView === "boolean" &&
      Object.hasOwn(report, "cpu") === (runs.length === 3),
  );
  if (Object.hasOwn(report, "cpu")) {
    fields(report.cpu, [...attribution, "excludedInspector"]);
    checkAttribution(report.cpu);
    requireEvidence(count(report.cpu.excludedInspector));
  }
  const samples = runs.map((row) => {
    fields(
      row,
      ["totalMs", "occurrences", "phases"],
      ["previewMs", "viewSha256"],
    );
    const { phases, ...sample } = row;
    values(phases, duration);
    requireEvidence(
      Object.keys(phases).every((key) => key.startsWith("webvowl.")) &&
        count(row.occurrences) &&
        duration(row.totalMs) &&
        validOpenWork(definition, row) &&
        (admitted.compareView
          ? digest(row.viewSha256)
          : row.viewSha256 === undefined),
    );
    return sample;
  });
  return {
    operation,
    inputBytes,
    samples,
    ...(report.cpu && { totalSamples: report.cpu.totalSamples }),
  };
}

// Accept only the completed, bounded private JSON produced by profileLoad
// (before the caller decorates it) or the WebVOWL worker. Admission supplies
// the expected application facts independently of the worker reply. The
// scheduler retains the original bytes and appends through the run validator.
export function profileObservation(
  definition,
  binding,
  bytes,
  admitted,
  files,
) {
  try {
    requireEvidence(Buffer.isBuffer(bytes) && bytes.length > 0);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const report = JSON.parse(text);
    // Producers use compact JSON. Reject ambiguous duplicate keys.
    // json-identity-contract: bytes; owner: private profile evidence; reason: Require the original compact worker JSON and reject duplicate keys.
    requireEvidence(object(report) && JSON.stringify(report) === text.trim());
    const observation =
      definition.method === "webvowl-open" ||
      definition.method === "webvowl-reopen"
        ? applicationObservation(definition, report, admitted)
        : loadObservation(definition, report, files, admitted?.plan);
    const phase = { id: "load-profile", ...observation };
    phase.trace = profileTrace(binding, phase, definition.method, bytes);
    return phase;
  } catch {
    // Syntax errors can include private document names and stack fragments.
    throw Error("Invalid private profile evidence");
  }
}

// The manifest proves byte identity. Independently reconstruct the sealed
// observation from those original files without returning private content.
export function verifyProfileObservation({ plan, cases, workers }, files) {
  const [{ definition }] = cases;
  const [subject] = plan.packages;
  const [{ binding, phases }] = workers;
  const { trace, ...sealed } = phases[0];
  const { trace: reportTrace, ...observed } = profileObservation(
    definition,
    binding,
    files.report,
    {
      plan,
      operation: definition.operation,
      compareView: definition.compareView,
      inputBytes: sealed.inputBytes,
      owlapi: subject.source === "signed-source" ? "SOURCE" : subject.version,
    },
    files,
  );
  if (
    trace.purpose !== reportTrace.purpose ||
    !isDeepStrictEqual(observed, sealed)
  )
    throw Error("Profile attachment disagrees with sealed observation");
}
