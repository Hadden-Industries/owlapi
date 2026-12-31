import { isDeepStrictEqual } from "node:util";
import {
  hasMemoryCheckpoints,
  readSourceLoadTrial,
  sourceThroughLoadClock,
} from "../owlapi-reference/comparison-clock.mjs";
import {
  comparisonIdentity,
  isRetryableStrictRefusal,
} from "../owlapi-reference/comparison-evidence.mjs";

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

function requireFact(valid) {
  if (!valid) throw Error("Invalid public load observation");
}

const count = (n) => Number.isSafeInteger(n) && n >= 0;
const digest = (id) => typeof id === "string" && /^[a-f0-9]{64}$/u.test(id);

/** Bind semantic replay to its admitted requests, packages and Java helper. */
export function blockAdmission(
  { caseId, semanticSha256: semantic, admissionSha256, pins },
  launch,
  packages,
  manifestSha256,
) {
  requireFact(digest(manifestSha256));
  return comparisonIdentity({
    admissionSha256,
    requestsSha256: pins.requestsSha256,
    semantic,
    launch,
    packages,
    caseId,
    manifestSha256,
  });
}

function nanos(values) {
  requireFact(Array.isArray(values));
  return Array.from(values, (n) => {
    requireFact(count(n) && n > 0);
    return n;
  });
}

// Keep only categories that can authorize a retry. Other diagnostics stay
// private, including arbitrary package-supplied error codes and messages.
function failureCode(error, reading) {
  if (reading) {
    requireFact(digest(error.categoryHash));
    return { categoryHash: error.categoryHash };
  }
  requireFact(
    (typeof error.category === "string" && error.category.length > 0) ||
      Number.isSafeInteger(error.category),
  );
  return { categoryHash: comparisonIdentity(error.category) };
}

function sequence(attempts, completed, reading) {
  requireFact(Array.isArray(attempts) && [1, 2].includes(attempts.length));
  return Array.from(attempts, (step, index) => {
    const { parsingMode, status } = step;
    requireFact(parsingMode === (index ? "compatible" : "strict"));
    if (index + 1 === attempts.length) {
      requireFact(status === (completed ? "completed" : "failed"));
      if (completed) return { parsingMode, status };
      requireFact(step.phase === "load");
      return {
        parsingMode,
        status,
        phase: "load",
        ...failureCode(step, reading),
      };
    }
    requireFact(
      status === "failed" &&
        step.phase === "load" &&
        isRetryableStrictRefusal(step),
    );
    const { category } = step;
    return {
      parsingMode,
      status,
      phase: "load",
      category,
      ...(category === "UNPARSABLE_ONTOLOGY" && {
        parserFailures: Array.from(step.parserFailures, (error) => {
          requireFact(isRetryableStrictRefusal({ category: error.category }));
          return { category: error.category };
        }),
      }),
    };
  });
}

function memory(points, cold, partial, engine) {
  const phases = cold ? ["before", "after"] : [];
  requireFact(
    Array.isArray(points) &&
      hasMemoryCheckpoints(
        { checkpoints: points },
        partial ? phases.slice(0, points.length) : phases,
        engine,
      ),
  );
  return Array.from(points, (p) => ({
    phase: p.phase,
    rssBytes: p.rssBytes,
    peakRssBytes: p.peakRssBytes,
    heapUsedBytes: p.heapUsedBytes,
    heapTotalBytes: p.heapTotalBytes,
    ...(engine === "js" && {
      externalBytes: p.externalBytes,
      arrayBufferBytes: p.arrayBufferBytes,
    }),
  }));
}

function intervals(sample, context, repetitions, reading) {
  const { slot, definition, transport } = context;
  const { engine, clock, sampleId, mode } = slot;
  const completed = sample.status === "completed";
  const wallNanos = nanos(sample.wallNanos);
  const values = { wallNanos };
  const failed = sample.refusalNanos !== undefined;
  if (failed) {
    requireFact(!completed);
    values.refusalNanos = nanos(sample.refusalNanos);
  }
  let refusals = values.refusalNanos?.length ?? 0;
  if (clock === sourceThroughLoadClock) {
    if (reading) {
      const imports = sample.sourceTransport.imports.map(
        (transport, index) => ({
          documentIRI: definition.imports[index].documentIRI,
          transport,
        }),
      );
      sample = {
        ...sample,
        sourceTransport: { root: sample.sourceTransport.root, imports },
      };
    }
    readSourceLoadTrial(sample, definition, engine, {
      sampleId,
      count: repetitions,
      isCold: mode === "cold",
    });
    const observed = sample.sourceTransport;
    if (engine === "js")
      requireFact(
        transport === "auto" ||
          (observed.root === transport &&
            observed.imports.every((item) => item.transport === transport)),
      );
    values.clock = clock;
    values.clockSource = sample.clockSource;
    values.sourceTransport = {
      root: observed.root,
      imports: Array.from(observed.imports, (item) => item.transport),
    };
    values.sourceToLoadNanos = nanos(sample.sourceToLoadNanos);
    values.sourceToLoadRefusalNanos = nanos(sample.sourceToLoadRefusalNanos);
    refusals = values.sourceToLoadRefusalNanos.length;
  } else {
    requireFact(
      sample.clock === undefined &&
        sample.clockSource === undefined &&
        sample.sourceToLoadNanos === undefined &&
        sample.sourceToLoadRefusalNanos === undefined &&
        (completed || sample.phase === "public-load"),
    );
    if (sample.sourceTransport !== undefined) {
      requireFact(
        engine === "js" &&
          ["stream", "string"].includes(sample.sourceTransport) &&
          (transport === "auto" || sample.sourceTransport === transport),
      );
      values.sourceTransport = sample.sourceTransport;
    } else
      requireFact(
        engine !== "js" || !transport || sample.networkAttempts === undefined,
      );
  }
  // Only the enclosing clock consumes the worker window. Date.now() rounds
  // endpoints to integer milliseconds. Sum in ns without losing precision.
  const { startedAtMs, finishedAtMs } = sample.workerWindow;
  const elapsed = [
    ...(values.sourceToLoadNanos ?? wallNanos),
    ...(values.sourceToLoadRefusalNanos ?? values.refusalNanos ?? []),
  ].reduce((sum, n) => sum + BigInt(n), 0n);
  requireFact(elapsed < (BigInt(finishedAtMs - startedAtMs) + 1n) * 1000000n);
  const total = wallNanos.length + refusals;
  requireFact(total <= repetitions);
  if (sample.networkAttempts !== undefined) {
    requireFact(count(sample.networkAttempts) && total === repetitions);
    requireFact(completed ? refusals === 0 : failed && refusals > 0);
    values.networkAttempts = sample.networkAttempts;
  } else requireFact(!completed && !failed && refusals === 0);

  if (engine === "js" && definition.scenario === "strict-first") {
    const steps = sample.loadSequences;
    requireFact(
      clock === "manager-load" &&
        !failed &&
        Array.isArray(steps) &&
        steps.length >= total &&
        steps.length <= Math.min(total + 1, repetitions),
    );
    values.loadSequences = Array.from(steps, (attempts, i) =>
      sequence(attempts, i < total, reading),
    );
  } else requireFact(sample.loadSequences === undefined);
  const limits = {};
  if (engine === "js")
    for (const key of ["maxInputBytes", "maxExpandedXmlBytes"]) {
      const expected = definition.jsLoaderOptions?.[key];
      if (expected === undefined) continue;
      requireFact(count(expected) && sample.documentLimits?.[key] === expected);
      limits[key] = expected;
    }
  if (Object.keys(limits).length) {
    requireFact(isDeepStrictEqual(sample.documentLimits, limits));
    values.documentLimits = limits;
  } else requireFact(sample.documentLimits === undefined);
  if (completed) {
    requireFact(count(sample.axioms) && sample.phase === undefined);
    values.axioms = sample.axioms;
  } else {
    requireFact(sample.axioms === undefined);
    values.phase = sample.phase;
  }
  return values;
}

// The common records cursor supplies the next frozen slot, one-based run
// attempt, zero-based position and lower time bound. No lookup by result ID.
// Definition comes from the admitted portable catalogue, never the worker.
function project(sample, context, reading) {
  const { slot, executionId, attempt, position, previousFinishMs, definition } =
    context;
  const { caseId, sampleId, engine, clock, mode, protocol } = slot;
  const { kind, status, workerWindow } = sample;
  const { startedAtMs, finishedAtMs } = workerWindow ?? {};
  if (!reading) {
    for (const key of Object.keys(sample))
      requireFact(
        [
          "caseId",
          "executionId",
          "sampleId",
          "kind",
          "status",
          "workerWindow",
          "checkpoints",
          "wallNanos",
          "refusalNanos",
          "networkAttempts",
          "axioms",
          "phase",
          "category",
          "message",
          "messageSha256",
          "details",
          "causes",
          "causesTruncated",
          "parserFailures",
          "loadSequences",
          "documentLimits",
          "clock",
          "clockSource",
          "sourceTransport",
          "sourceToLoadNanos",
          "sourceToLoadRefusalNanos",
        ].includes(key),
      );
  }
  const cold = mode === "cold";
  const workerError = kind === "worker-error";
  requireFact(
    digest(executionId) &&
      executionId === sample.executionId &&
      comparisonIdentity(definition) === caseId &&
      caseId === sample.caseId &&
      typeof sampleId === "string" &&
      sampleId.length > 0 &&
      sampleId === sample.sampleId &&
      count(attempt) &&
      attempt > 0 &&
      count(position) &&
      count(previousFinishMs) &&
      count(startedAtMs) &&
      count(finishedAtMs) &&
      startedAtMs >= previousFinishMs &&
      finishedAtMs >= startedAtMs &&
      ["js", "java"].includes(engine) &&
      ["cold", "warm"].includes(mode) &&
      ["manager-load", sourceThroughLoadClock].includes(clock) &&
      protocol.clock === (clock === "manager-load" ? undefined : clock) &&
      !protocol.loadOnly &&
      !protocol.materializeAxioms &&
      !protocol.allocationProfile &&
      count(protocol.warmups) &&
      count(protocol.repetitions) &&
      protocol.repetitions > 0 &&
      (workerError ? status === "failed" : kind === "sample") &&
      ["completed", "failed"].includes(status) &&
      sample.witness === undefined &&
      sample.allocationProfile === undefined,
  );
  const repetitions = cold ? 1 : protocol.repetitions;
  if (workerError)
    for (const name of [
      "wallNanos",
      "refusalNanos",
      "sourceToLoadNanos",
      "sourceToLoadRefusalNanos",
      "loadSequences",
      "axioms",
      "networkAttempts",
      "phase",
      "clock",
      "clockSource",
      "sourceTransport",
      "documentLimits",
    ])
      requireFact(sample[name] === undefined);
  return {
    position,
    attempt,
    engine,
    mode,
    clock,
    unit: "ns",
    warmups: cold ? 0 : protocol.warmups,
    repetitions,
    ...(slot.variant && {
      block: slot.block,
      process: slot.process,
      variant: slot.variant,
    }),
    sample: {
      caseId,
      executionId,
      sampleId,
      kind,
      status,
      workerWindow: { startedAtMs, finishedAtMs },
      checkpoints: memory(
        workerError && sample.checkpoints === undefined
          ? []
          : sample.checkpoints,
        cold,
        workerError ||
          (status === "failed" && sample.networkAttempts === undefined),
        engine,
      ),
      ...(status === "failed" && failureCode(sample, reading)),
      ...(!workerError && intervals(sample, context, repetitions, reading)),
    },
  };
}

/** Payload for the shared v3 writer. Does not mutate the private receipt. */
export function blockObservation(sample, context) {
  return project(sample, context, false);
}

/** Return only the validated native sample. Existing report checks still own
 * network, model, refusal and comparison eligibility. Never invent a pair. */
export function readBlockObservation(row, context) {
  const expected = project(row.sample, context, true);
  requireFact(isDeepStrictEqual(row, expected));
  const { sample } = expected;
  if (sample.clock === sourceThroughLoadClock)
    sample.sourceTransport.imports = sample.sourceTransport.imports.map(
      (transport, index) => ({
        documentIRI: context.definition.imports[index].documentIRI,
        transport,
      }),
    );
  if (
    sample.kind === "sample" &&
    sample.status === "failed" &&
    typeof context.expectedRefusal === "string" &&
    sample.categoryHash === comparisonIdentity(context.expectedRefusal)
  )
    sample.category = context.expectedRefusal;
  return sample;
}

export function boundMemoryProtocol(
  coldSamples,
  { subject, fixtureSha256, javaBasis, definitions, limits, javascript },
  attemptId,
  host,
) {
  if (
    typeof attemptId !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(attemptId)
  )
    throw new Error("Missing API memory attempt identity");
  const protocol = {
    version: 1,
    boundary: "first-api-workload-invocation",
    platform: host.platform,
    arch: host.arch,
    coldSamples,
    attemptId,
    supported: ["win32", "linux"].includes(host.platform),
  };
  return {
    ...protocol,
    executionId: comparisonIdentity({
      protocol,
      subject,
      fixtureSha256,
      javaBasis,
      definitions,
      limits,
      javascript,
    }),
  };
}

export function memoryTrialIdentity(input, engine, index, executionId) {
  return {
    caseId: comparisonIdentity({ input, engine }),
    executionId,
    sampleId: `${engine}-cold-${index}`,
  };
}

export function checkMemoryTrial(
  trial,
  identity,
  input,
  key,
  javaVersion,
  oracleVersion,
  nodeVersion,
) {
  const engine = key === "java" ? "java" : "js";
  if (
    trial?.kind !== "sample" ||
    trial.status !== "completed" ||
    trial.input !== input ||
    trial.caseId !== identity.caseId ||
    trial.executionId !== identity.executionId ||
    trial.sampleId !== identity.sampleId ||
    !Number.isSafeInteger(trial.verificationCount) ||
    (engine === "java"
      ? trial.owlapiVersion !== oracleVersion ||
        trial.javaVersion !== javaVersion
      : trial.behaviorProfileId !== key || trial.nodeVersion !== nodeVersion) ||
    !hasMemoryCheckpoints(trial, ["before", "after"], engine) ||
    trial.checkpoints[1].peakRssBytes < trial.checkpoints[0].peakRssBytes
  )
    throw new Error(
      `Invalid API memory sample for ${input} (${identity.sampleId})`,
    );
}

export function memoryRoster(definitions) {
  const roster = new Map();
  for (const { input, behaviorProfileId } of definitions) {
    if (!roster.has(input)) roster.set(input, ["java"]);
    roster.get(input).push(behaviorProfileId);
  }
  return roster;
}

/** A Java sample serves every selected JS profile for that input and round. */
export function* benchmarkMemoryTrials(definitions, protocol) {
  if (!Number.isSafeInteger(protocol.coldSamples) || protocol.coldSamples < 1)
    throw Error("API memory requires a positive cold sample count");
  if (!protocol.supported) return;
  for (const [input, engines] of memoryRoster(definitions)) {
    for (let index = 0; index < protocol.coldSamples; index++) {
      for (let slot = 0; slot < engines.length; slot++) {
        const engine = engines[(slot + index) % engines.length];
        yield {
          input,
          engine,
          index,
          slot,
          identity: memoryTrialIdentity(
            input,
            engine,
            index,
            protocol.executionId,
          ),
          lastForInput:
            index === protocol.coldSamples - 1 && slot === engines.length - 1,
        };
      }
    }
  }
}

export function requireBenchmarkWitness(
  witness,
  fixtureSha256,
  { oracle, jdk },
) {
  if (
    witness?.evidence?.summary?.failed !== 0 ||
    witness.fixtureSha256 !== fixtureSha256 ||
    witness.evidence.classpathLockSha256 !== oracle.lockSha256 ||
    comparisonIdentity(witness.evidence.java) !== comparisonIdentity(jdk)
  )
    throw new Error(
      "Live benchmarks require a successful matching independent Java witness",
    );
}
