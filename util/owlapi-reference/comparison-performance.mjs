import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import {
  arch,
  availableParallelism,
  platform,
  release,
  totalmem,
} from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { median } from "./comparison-statistics.mjs";
import { executeComparisonProcess } from "./comparison-oracle.mjs";
import { comparisonIdentity } from "./comparison-evidence.mjs";
import { startsManager } from "./comparison-clock.mjs";

/** Identify the host basis of a native or JS resource series, including independently retained series. */
export function comparisonMeasurementHost() {
  return {
    platform: platform(),
    release: release(),
    arch: arch(),
    logicalProcessors: availableParallelism(),
    physicalMemoryBytes: totalmem(),
  };
}

/** Suspend a JS worker outside its operation while the parent reads its OS counters. */
export function performanceWorkerReporter({
  caseId,
  executionId,
  sampleId,
  retainProgress,
}) {
  const emit = (message, callback) =>
    process.stdout.write(
      JSON.stringify({ caseId, executionId, sampleId, ...message }) + "\n",
      callback,
    );
  return {
    emit,
    flush: (message) =>
      new Promise((resolve, reject) =>
        emit(message, (error) => (error ? reject(error) : resolve())),
      ),
    async checkpoint(phase, operation) {
      const waiting = once(process.stdin, "data");
      const { heapUsed, heapTotal, external, arrayBuffers } =
        process.memoryUsage();
      emit({
        kind: "checkpoint",
        phase,
        pid: process.pid,
        ...(retainProgress && operation && { operation }),
        heapUsedBytes: heapUsed,
        heapTotalBytes: heapTotal,
        externalBytes: external,
        arrayBufferBytes: arrayBuffers,
      });
      process.stdin.resume();
      const [acknowledgement] = await waiting;
      process.stdin.pause();
      if (acknowledgement.toString() !== ".")
        throw new Error("Working-set observer disconnected");
    },
  };
}

async function observeWorkingSet(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0)
    throw new Error("Invalid worker process identity");
  if (process.platform === "win32") {
    const powershell = join(
      process.env.SystemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const command = [
      `$worker = Get-Process -Id ${pid} -ErrorAction Stop`,
      "[ordered]@{rssBytes=$worker.WorkingSet64;peakRssBytes=$worker.PeakWorkingSet64} | ConvertTo-Json -Compress",
    ].join("\n");
    const result = await executeComparisonProcess(
      powershell,
      ["-NoProfile", "-NonInteractive", "-Command", command],
      {
        timeout: 15_000,
      },
    );
    if (result.exitCode !== 0)
      throw new Error("Could not read Windows process working set");
    return JSON.parse(result.stdout);
  }
  if (process.platform === "linux") {
    const status = await readFile(`/proc/${pid}/status`, "utf8");
    const value = (field) =>
      Number(new RegExp(`^${field}:\\s+(\\d+) kB$`, "mu").exec(status)?.[1]);
    return {
      rssBytes: value("VmRSS") * 1024,
      peakRssBytes: value("VmHWM") * 1024,
    };
  }
  throw new Error(`Working-set sampling is unavailable on ${process.platform}`);
}

/** A worker suspends outside the load clock until its parent has observed each checkpoint.
 * An optional stream validates progress messages and retains the accepted prefix on failure.
 * Only OS sampling failures carry ERR_WORKING_SET_OBSERVATION. Child errors retain their code.
 * Only a confirmed spawn can have a worker exit. A failed launch can also
 * emit close with an OS error number, which is not a package exit code. */
export async function measureComparisonWorker(
  worker,
  { caseId, executionId, sampleId, materializeAxioms = false },
  mode,
  timeoutMs,
  stream,
) {
  let child, exited;
  try {
    child = spawn(worker.file, worker.args, {
      ...worker.options,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      signal: AbortSignal.timeout(timeoutMs),
    });
    exited = new Promise((resolve) => child.once("close", resolve));
    await once(child, "spawn");
  } catch (error) {
    if (exited) await exited;
    error.workerStarted = false;
    throw error;
  }
  let failure;
  let stderr = "";
  child.on("error", (error) => {
    if (error.code === "ABORT_ERR" || !failure) failure = error;
  });
  child.stdin.on("error", (error) => {
    failure ??= error;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-65_536);
  });
  const checkpoints = [];
  const phases = materializeAxioms
    ? ["before", "after", "materialized"]
    : ["before", "after"];
  let result;
  // Bound raw bytes before readline can buffer an unterminated line.
  if (worker.maxBuffer !== undefined) {
    let remaining = worker.maxBuffer;
    child.stdout.on("data", (chunk) => {
      remaining -= chunk.length;
      if (remaining < 0 && !failure) {
        failure = Error("Worker output exceeded its limit");
        child.kill(worker.options?.killSignal);
      }
    });
  }
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (worker.maxBuffer !== undefined && failure) throw failure;
      const message = JSON.parse(line);
      if (
        message.caseId !== caseId ||
        message.executionId !== executionId ||
        message.sampleId !== sampleId ||
        result
      )
        throw new Error("Worker changed its performance case identity");
      if (message.kind === "checkpoint") {
        const phase = phases[checkpoints.length];
        if (
          mode !== "cold" ||
          phase === undefined ||
          message.phase !== phase ||
          message.pid !== child.pid
        ) {
          throw new Error("Unexpected load measurement checkpoint");
        }
        stream?.accept(message, checkpoints.length);
        let workingSet;
        try {
          workingSet = await observeWorkingSet(child.pid);
          if (
            !hasWorkingSet({ ...workingSet, phase }, phase, checkpoints.at(-1))
          ) {
            throw new Error("Invalid OS process working-set observation");
          }
        } catch (cause) {
          // A timeout or crash can remove the process during the OS query.
          if (failure || child.exitCode !== null || child.signalCode !== null) {
            break;
          }
          const error = new Error("Working-set observation failed", { cause });
          error.code = "ERR_WORKING_SET_OBSERVATION";
          throw error;
        }
        checkpoints.push({
          ...workingSet,
          phase,
          heapUsedBytes: message.heapUsedBytes,
          heapTotalBytes: message.heapTotalBytes,
          ...(message.externalBytes === undefined
            ? {}
            : {
                externalBytes: message.externalBytes,
                arrayBufferBytes: message.arrayBufferBytes,
              }),
        });
        child.stdin.write(".");
      } else if (message.kind === "sample") {
        result = stream ? stream.accept(message, checkpoints.length) : message;
        child.stdin.end();
      } else if (stream) {
        stream.accept(message, checkpoints.length);
      } else throw new Error("Unknown performance worker message");
    }
  } catch (cause) {
    // Apply the launcher's deadline signal to immediate protocol failures too.
    const killSignal = worker.options?.killSignal;
    const stopped = child.kill(killSignal);
    const code = await exited;
    stream?.guard?.check();
    // The child can exit between the failed OS query and the kill. Only
    // credit a sampler stop when the launcher actually terminated it.
    let error = failure?.code === "ABORT_ERR" ? failure : cause;
    if (
      stream &&
      error.code === "ERR_WORKING_SET_OBSERVATION" &&
      (!stopped || child.signalCode !== (killSignal ?? "SIGTERM"))
    )
      error = new Error("Performance worker exited during observation", {
        cause,
      });
    error.workerStarted = true;
    error.workerExitCode = code;
    error.checkpoints = checkpoints;
    if (stream) error.progress = stream.progress;
    throw error;
  } finally {
    lines.close();
  }
  const code = await exited;
  stream?.guard?.check({
    requireCompletion: !failure && code === 0 && Boolean(result),
  });
  if (failure || code !== 0 || !result) {
    const error = new Error(
      failure?.message ?? `Performance worker incomplete: ${stderr.trim()}`,
    );
    error.workerStarted = true;
    error.workerExitCode = code;
    error.checkpoints = checkpoints;
    if (stream) error.progress = stream.progress;
    if (failure?.code) {
      error.code = failure.code;
    }
    throw error;
  }
  if (
    result.status === "completed" &&
    mode === "cold" &&
    checkpoints.length !== phases.length
  ) {
    const error = new Error(
      "Performance worker did not finish its OS observations",
    );
    error.workerStarted = true;
    throw error;
  }
  return { ...result, checkpoints };
}

/** Compute process-footprint medians from paired OS checkpoints in each cold trial. */
export function summarizeBenchmarkMemory(trials) {
  return {
    beforeRssBytes: median(trials.map((t) => t.checkpoints[0].rssBytes)),
    afterRssBytes: median(trials.map((t) => t.checkpoints[1].rssBytes)),
    peakRssBytes: median(trials.map((t) => t.checkpoints[1].peakRssBytes)),
    peakGrowthBytes: median(
      trials.map(
        (t) => t.checkpoints[1].peakRssBytes - t.checkpoints[0].peakRssBytes,
      ),
    ),
  };
}

const byteCount = (value) => Number.isSafeInteger(value) && value >= 0;

function hasTimings(sample, identity, repetitions, slot) {
  return (
    sample?.status === "completed" &&
    sample.caseId === identity.caseId &&
    sample.executionId === identity.executionId &&
    sample.sampleId === slot &&
    Array.isArray(sample.wallNanos) &&
    sample.wallNanos.length === repetitions &&
    sample.wallNanos.every((nanos) => Number.isSafeInteger(nanos) && nanos > 0)
  );
}

function hasWorkingSet(point, phase, previous) {
  return (
    point?.phase === phase &&
    byteCount(point.rssBytes) &&
    point.rssBytes > 0 &&
    byteCount(point.peakRssBytes) &&
    point.peakRssBytes >= point.rssBytes &&
    (!previous || point.peakRssBytes >= previous.peakRssBytes)
  );
}

function validLoadWitness({ witness, axioms, networkAttempts }) {
  return (
    networkAttempts === 0 &&
    byteCount(axioms) &&
    witness?.axioms === axioms &&
    witness.identity &&
    ["ontologyIRI", "versionIRI"].every(
      (key) =>
        witness.identity[key] === null ||
        typeof witness.identity[key] === "string",
    ) &&
    byteCount(witness.ontologyAnnotations) &&
    Array.isArray(witness.imports) &&
    witness.imports.every((iri) => typeof iri === "string")
  );
}

export function hasMemoryCheckpoints(sample, phases, engine) {
  return (
    Array.isArray(sample.checkpoints) &&
    sample.checkpoints.length === phases.length &&
    sample.checkpoints.every(
      (point, i) =>
        hasWorkingSet(point, phases[i], sample.checkpoints[i - 1]) &&
        byteCount(point.heapUsedBytes) &&
        byteCount(point.heapTotalBytes) &&
        point.heapTotalBytes >= point.heapUsedBytes &&
        (engine !== "js" ||
          (byteCount(point.externalBytes) &&
            byteCount(point.arrayBufferBytes))),
    )
  );
}

/** Reconstruct the public load and optional materialization peaks from the original samples. */
export function isolatedLoadReport(samples, protocol, identity) {
  const summary = {};
  const witnesses = new Set();
  const ontologyIds = new Set();
  let consistentTrials = true;
  const phases = protocol.materializeAxioms
    ? ["before", "after", "materialized"]
    : ["before", "after"];
  let complete = true;
  if (Object.keys(samples ?? {}).length !== protocol.engines.length)
    throw new Error("Wrong set of load-only sample engines");
  for (const engine of protocol.engines) {
    const engineWitnesses = new Set();
    const cold = samples[engine]?.cold;
    if (!Array.isArray(cold) || cold.length !== protocol.coldSamples)
      throw new Error("Wrong number of isolated cold loads");
    const peaks = [],
      durations = [],
      setPeaks = [];
    for (const [index, sample] of cold.entries()) {
      if (sample?.status !== "completed") {
        complete = false;
        continue;
      }
      if (
        !hasTimings(sample, identity, 1, `${engine}-cold-${index}`) ||
        !validLoadWitness(sample) ||
        !hasMemoryCheckpoints(sample, phases, engine) ||
        (engine === "js" &&
          (!["stream", "string"].includes(sample.sourceTransport) ||
            (protocol.sourceTransport !== "auto" &&
              sample.sourceTransport !== protocol.sourceTransport)))
      )
        throw new Error("Invalid isolated load witness or phase checkpoint");
      peaks.push(sample.checkpoints[1].peakRssBytes);
      durations.push(sample.wallNanos[0]);
      if (protocol.materializeAxioms)
        setPeaks.push(sample.checkpoints[2].peakRssBytes);
      const digest = comparisonIdentity(sample.witness);
      engineWitnesses.add(digest);
      witnesses.add(digest);
      ontologyIds.add(comparisonIdentity(sample.witness.identity));
    }
    if (engineWitnesses.size > 1) consistentTrials = false;
    if (peaks.length === cold.length) {
      summary[engine] = {
        coldPeakBytes: median(peaks),
        coldMedianNanos: median(durations),
        ...(setPeaks.length ? { materializedPeakBytes: median(setPeaks) } : {}),
      };
    }
  }
  const unequalWork =
    complete &&
    consistentTrials &&
    ontologyIds.size === 1 &&
    witnesses.size > 1;
  const status = !complete
    ? "incomplete"
    : !consistentTrials || ontologyIds.size !== 1
      ? "failed"
      : protocol.allocationProfile || unequalWork
        ? "diagnostic-only"
        : "observed";
  return {
    status,
    measurementKind: protocol.allocationProfile
      ? "allocation-profile"
      : "clean",
    ...(unequalWork
      ? {
          reason:
            "The engines returned different load witnesses for the same ontology",
        }
      : {}),
    ...(protocol.allocationProfile || unequalWork
      ? { diagnosticSummary: summary }
      : { summary }),
    witnessDigests: [...witnesses].sort(),
    boundary: "loadOntologyFromOntologyDocument",
  };
}

function loadRefusalSummary(engine, samples, protocol, identity, category) {
  if (!category) return undefined;
  const matches = (sample, slot, count) =>
    sample?.status === "failed" &&
    sample.phase === "public-load" &&
    sample.category === category &&
    sample.networkAttempts === 0 &&
    sample.caseId === identity.caseId &&
    sample.executionId === identity.executionId &&
    sample.sampleId === slot &&
    Array.isArray(sample.wallNanos) &&
    sample.wallNanos.length === 0 &&
    Array.isArray(sample.refusalNanos) &&
    sample.refusalNanos.length === count &&
    sample.refusalNanos.every(
      (nanos) => Number.isSafeInteger(nanos) && nanos > 0,
    );
  if (
    !samples.cold.every(
      (sample, i) =>
        matches(sample, `${engine}-cold-${i}`, 1) &&
        hasMemoryCheckpoints(sample, ["before", "after"], engine),
    ) ||
    !matches(samples.warm, `${engine}-warm-0`, protocol.repetitions)
  )
    return undefined;
  return {
    category,
    coldPeakBytes: median(
      samples.cold.map((sample) => sample.checkpoints[1].peakRssBytes),
    ),
    coldMedianNanos: median(
      samples.cold.map((sample) => sample.refusalNanos[0]),
    ),
    warmMedianNanos: median(samples.warm.refusalNanos),
  };
}

/** One group per native load within this execution. JS parser settings do not change that load. */
export function planJavaLoadSeries(entries) {
  const byInput = new Map();
  const byCase = new Map();
  for (const { caseId, definition } of entries) {
    if (definition.scenario !== "direct-load") continue;
    const key = comparisonIdentity({
      input: definition.input,
      imports: definition.imports,
      originalRdfXml: definition.originalRdfXml ?? null,
      javaXml: definition.javaXml ?? null,
      javaTurtle: definition.javaTurtle ?? null,
      javaRdfXml: definition.javaRdfXml ?? null,
    });
    if (!byInput.has(key)) byInput.set(key, { key, caseId });
    byCase.set(caseId, byInput.get(key));
  }
  return byCase;
}

export function loadPerformanceReport({
  samples,
  sameOperation,
  expectedCounts,
  expectedRefusals = {},
  protocol,
  identity,
  javaIdentity = identity,
  jsOnly = false,
}) {
  const engines = jsOnly ? ["js"] : ["js", "java"];
  if (
    Object.keys(samples ?? {}).length !== engines.length ||
    engines.some(
      (engine) =>
        !Array.isArray(samples[engine]?.cold) ||
        samples[engine].cold.length !== protocol.coldSamples,
    )
  ) {
    throw new Error(
      "The performance report lacks the requested cold sample count",
    );
  }
  const identityFor = (engine) => (engine === "java" ? javaIdentity : identity);
  const hasMeasurements = (engine, sample, slot) =>
    hasTimings(sample, identityFor(engine), 1, slot) &&
    sample.checkpoints?.length === 2 &&
    sample.checkpoints.every((point, index) =>
      hasWorkingSet(
        point,
        ["before", "after"][index],
        sample.checkpoints[index - 1],
      ),
    );
  const allCompleted = engines.every((engine) => {
    const { cold, warm } = samples[engine];
    const expected = expectedCounts[engine];
    const matches = (sample) =>
      Number.isSafeInteger(expected) &&
      sample.axioms === expected &&
      sample.networkAttempts === 0;
    return (
      cold.every(
        (sample, index) =>
          hasMeasurements(engine, sample, `${engine}-cold-${index}`) &&
          matches(sample),
      ) &&
      hasTimings(
        warm,
        identityFor(engine),
        protocol.repetitions,
        `${engine}-warm-0`,
      ) &&
      matches(warm)
    );
  });
  const comparable = sameOperation && allCompleted;
  const summary = Object.fromEntries(
    Object.entries(samples).map(([engine, { cold, warm }]) => [
      engine,
      {
        coldPeakBytes: cold.every((sample, index) =>
          hasMeasurements(engine, sample, `${engine}-cold-${index}`),
        )
          ? median(
              cold.map(({ checkpoints }) => checkpoints.at(-1).peakRssBytes),
            )
          : null,
        warmMedianNanos: hasTimings(
          warm,
          identityFor(engine),
          protocol.repetitions,
          `${engine}-warm-0`,
        )
          ? median(warm.wallNanos)
          : null,
      },
    ]),
  );
  for (const engine of engines) {
    const refusal = loadRefusalSummary(
      engine,
      samples[engine],
      protocol,
      identityFor(engine),
      expectedRefusals[engine],
    );
    if (refusal) summary[engine].refusal = refusal;
  }
  return {
    schemaVersion: 1,
    boundary: "loadOntologyFromOntologyDocument",
    host: comparisonMeasurementHost(),
    samples,
    summary,
    comparison: jsOnly
      ? {
          status: "js-only",
          equivalentLoad: sameOperation,
          completedSamples: allCompleted,
        }
      : comparable
        ? {
            status: "qualified",
            peakRssRatio: summary.js.coldPeakBytes / summary.java.coldPeakBytes,
            warmTimeRatio:
              summary.js.warmMedianNanos / summary.java.warmMedianNanos,
          }
        : {
            status: "diagnostic-only",
            reason: sameOperation
              ? "A worker failed or returned a different model count"
              : "An independent untimed comparison has not established equivalent completed loads",
          },
  };
}

export const sourceThroughLoadClock = "source-through-load";
const sourceClockNames = {
  js: "process.hrtime.bigint",
  java: "System.nanoTime",
};
const sourceTransports = {
  js: ["lazy-stream", "eager-string"],
  java: ["file-stream"],
};
const sourceFailurePhases = [
  "root-acquisition",
  "import-acquisition",
  "public-load",
];

/** Read and validate exact source and nested manager timing for one worker. */
export function readSourceLoadTrial(
  trial,
  definition,
  engine,
  { sampleId, count, isCold = false },
) {
  const expectedImports = definition.imports.map(
    ({ documentIRI }) => documentIRI,
  );
  const positiveNanos = (n) => Number.isSafeInteger(n) && n > 0;
  assert.equal(
    trial?.sampleId,
    sampleId,
    "Incorrect source-through-load trial identity",
  );
  if (trial.kind === "worker-error") {
    assert.equal(trial.status, "failed");
    return null;
  }
  if (engine === "js")
    for (const [limit, value] of Object.entries(
      definition.jsLoaderOptions ?? {},
    ))
      if (limit === "maxInputBytes" || limit === "maxExpandedXmlBytes")
        assert.equal(
          trial.documentLimits?.[limit],
          value,
          "Source trial changed its document limit",
        );
  assert.equal(
    trial.clock,
    sourceThroughLoadClock,
    "Missing source-through-load worker clock",
  );
  assert.equal(trial.clockSource, sourceClockNames[engine]);
  const observed = trial.sourceTransport;
  assert.ok(
    sourceTransports[engine].includes(observed?.root),
    "Invalid source root transport",
  );
  assert.ok(
    Array.isArray(observed.imports) &&
      observed.imports.length === expectedImports.length &&
      observed.imports.every(
        ({ documentIRI }, i) => documentIRI === expectedImports[i],
      ),
    "Source import transports differ from the pinned input",
  );
  assert.ok(
    observed.imports.every(({ transport }) =>
      sourceTransports[engine].includes(transport),
    ),
    "Invalid source import transport",
  );

  const {
    sourceToLoadNanos,
    sourceToLoadRefusalNanos,
    wallNanos,
    refusalNanos = [],
  } = trial;
  for (const timing of [
    sourceToLoadNanos,
    sourceToLoadRefusalNanos,
    wallNanos,
    refusalNanos,
  ])
    assert.ok(
      Array.isArray(timing) && timing.every(positiveNanos),
      "Invalid exact source-through-load timings",
    );
  assert.ok(
    sourceToLoadNanos.length + sourceToLoadRefusalNanos.length <= count,
    "Too many source-through-load timings",
  );
  assert.equal(
    sourceToLoadNanos.length,
    wallNanos.length,
    "Missing nested manager load interval",
  );
  const completed = trial.status === "completed";
  if (completed) {
    assert.equal(sourceToLoadNanos.length, count);
    assert.equal(sourceToLoadRefusalNanos.length, 0);
  } else {
    assert.equal(trial.status, "failed");
    assert.ok(
      sourceFailurePhases.includes(trial.phase),
      "Invalid source-through-load failure stage",
    );
  }
  const beforeManager =
    !completed && !startsManager(trial.phase, observed.root);
  assert.equal(
    refusalNanos.length,
    beforeManager ? 0 : sourceToLoadRefusalNanos.length,
    "Incorrect nested manager refusal interval",
  );
  for (const [outer, inner] of [
    [sourceToLoadNanos, wallNanos],
    [sourceToLoadRefusalNanos, refusalNanos],
  ])
    assert.ok(
      inner.every((n, i) => outer[i] >= n),
      "Source-through-load interval is shorter than its manager interval",
    );

  const times = completed ? sourceToLoadNanos : sourceToLoadRefusalNanos;
  const manager = completed ? wallNanos : refusalNanos;
  const [before, after] = trial.checkpoints ?? [];
  const observedCold =
    before?.phase === "before" &&
    after?.phase === "after" &&
    Number.isSafeInteger(after.peakRssBytes) &&
    after.peakRssBytes > 0;
  return {
    transport: observed,
    times,
    manager,
    phase: completed ? null : trial.phase,
    outcome: completed ? "load" : "refusal",
    complete: times.length === count && (!isCold || observedCold),
  };
}

/** Read the source clock and its nested manager interval from the same raw trial. */
export function reportSourceLoadSummary(series, definition, engine) {
  if (!series) return null;
  const { cold, warm, protocol } = series;
  assert.equal(
    protocol?.clock,
    sourceThroughLoadClock,
    "Incorrect source-through-load protocol",
  );
  const { coldSamples, repetitions } = protocol;
  assert.ok(
    [coldSamples, repetitions].every((n) => Number.isSafeInteger(n) && n > 0),
  );
  assert.equal(
    cold.length,
    coldSamples,
    "Incomplete source-through-load cold series",
  );
  const coldTrials = cold.map((trial, i) =>
    readSourceLoadTrial(trial, definition, engine, {
      sampleId: `source-${engine}-cold-${i}`,
      count: 1,
      isCold: true,
    }),
  );
  const warmTrial = readSourceLoadTrial(warm, definition, engine, {
    sampleId: `source-${engine}-warm-0`,
    count: repetitions,
  });
  const transports = [warmTrial, ...coldTrials]
    .filter(Boolean)
    .map(({ transport }) => transport);
  const transport = transports[0];
  assert.ok(
    transports.every(
      (value) => comparisonIdentity(value) === comparisonIdentity(transport),
    ),
    "The source transport changed between trials",
  );
  if (
    engine === "js" &&
    protocol.jsTransport &&
    protocol.jsTransport !== "auto" &&
    transport
  ) {
    assert.equal(
      transport.root,
      protocol.jsTransport,
      "Source root differs from the selected transport",
    );
    assert.ok(
      transport.imports.every(
        (entry) => entry.transport === protocol.jsTransport,
      ),
      "Source imports differ from the selected transport",
    );
  }
  const outcome = warmTrial?.outcome ?? coldTrials.find(Boolean)?.outcome;
  const commonOutcome = [warmTrial, ...coldTrials].every(
    (trial) => !trial || trial.outcome === outcome,
  );
  const coldNanos = coldTrials.filter(Boolean).flatMap(({ times }) => times);
  const coldManagerNanos = coldTrials
    .filter(Boolean)
    .flatMap(({ manager }) => manager);
  return {
    transport: transport ?? null,
    outcome: commonOutcome ? outcome : "mixed",
    phases: [
      ...new Set(
        [warmTrial, ...coldTrials].map((trial) => trial?.phase).filter(Boolean),
      ),
    ],
    complete:
      commonOutcome &&
      warmTrial?.complete === true &&
      coldTrials.every((trial) => trial?.complete),
    coldNs: commonOutcome && coldNanos.length ? median(coldNanos) : null,
    warmNs:
      commonOutcome && warmTrial?.times.length ? median(warmTrial.times) : null,
    coldManagerNs:
      commonOutcome && coldManagerNanos.length
        ? median(coldManagerNanos)
        : null,
    warmManagerNs:
      commonOutcome && warmTrial?.manager.length
        ? median(warmTrial.manager)
        : null,
  };
}
