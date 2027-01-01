import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";

/** Eager root I/O and source construction precede the manager call. */
export function startsManager(phase, transport) {
  return (
    phase !== "source-construction" &&
    !(phase === "root-acquisition" && transport === "eager-string")
  );
}

export const byteCount = (value) => Number.isSafeInteger(value) && value >= 0;

// Wire replies carry just the requested limits. A full in-process manager
// configuration (readSourceLoadTrial) can also contain unrelated defaults.
export function checkedDocumentLimits(sample, loaderOptions) {
  const limits = {};
  for (const key of ["maxInputBytes", "maxExpandedXmlBytes"]) {
    const expected = loaderOptions?.[key];
    if (expected === undefined) continue;
    if (!byteCount(expected)) throw Error("Invalid public load observation");
    limits[key] = expected;
  }
  const requested = Object.keys(limits).length > 0;
  if (!isDeepStrictEqual(sample.documentLimits, requested ? limits : undefined))
    throw Error("Invalid public load observation");
  return requested ? { documentLimits: limits } : {};
}

export function hasWorkingSet(point, phase, previous) {
  return (
    point?.phase === phase &&
    byteCount(point.rssBytes) &&
    point.rssBytes > 0 &&
    byteCount(point.peakRssBytes) &&
    point.peakRssBytes >= point.rssBytes &&
    (!previous || point.peakRssBytes >= previous.peakRssBytes)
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
