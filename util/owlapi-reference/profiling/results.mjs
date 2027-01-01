import assert from "node:assert/strict";

export function profileRepetitions(baselineMs, count) {
  return (
    count ??
    (baselineMs === undefined
      ? 4
      : Math.min(96, Math.max(4, Math.ceil(800 / baselineMs))))
  );
}

export function profileRepetitionPolicy(baselineMs, count) {
  return count !== undefined
    ? "explicit"
    : baselineMs === undefined
      ? "bounded-packed-default"
      : "historical-baseline";
}

// Admission and replay must agree on which application work a source can do.
export function validWebVowlProfile({
  method,
  source,
  canonical,
  compareView,
  runCount,
}) {
  if (typeof compareView !== "boolean") return false;
  if (
    source !== "webvowl-installed" &&
    !(source === "signed-source" && compareView)
  )
    return false;
  if (method === "webvowl-reopen")
    return canonical && !compareView && runCount === 3;
  return (
    method === "webvowl-open" &&
    (runCount === 4 || (!compareView && runCount === 3))
  );
}

// An OWL comparison fingerprints the published preview. A canonical open
// has only a final inspection, and ordinary opens need no preview.
export function validOpenWork(
  { operation, compareView },
  { previewMs, totalMs, occurrences },
) {
  if (operation === "open-canonical-model") return previewMs === undefined;
  if (previewMs === undefined) return !compareView;
  return (
    Number.isFinite(previewMs) &&
    previewMs >= 0 &&
    previewMs <= totalMs &&
    (!compareView || (previewMs > 0 && occurrences > 0))
  );
}

// Only exclusive phases partition the load. Raw stages can nest.
export function exclusivePhasesAgree(phaseMs, totalMs) {
  const sum = Object.values(phaseMs).reduce((a, b) => a + b, 0);
  return Math.abs(sum - totalMs) < 0.1;
}

export function cpuSummary(profile) {
  const { iterations, ...stats } = profile;
  assert.equal(
    Object.values(stats.families).reduce((a, b) => a + b, 0),
    stats.totalSamples,
  );
  if (!iterations) return stats;
  const phases = [
    ...new Set(iterations.flatMap((it) => Object.keys(it.phaseMs))),
  ].sort();
  const documents = [
    ...new Set(iterations.flatMap((it) => Object.keys(it.documentMs))),
  ].sort();
  for (const it of iterations)
    assert.ok(exclusivePhasesAgree(it.phaseMs, it.totalMs));
  return {
    ...stats,
    phases,
    documents,
    iterations: iterations.map(
      ({ phaseMs, phaseCalls, documentMs, ...observations }) => ({
        ...observations,
        phaseMs: phases.map((key) => phaseMs[key] ?? null),
        phaseCalls: phases.map((key) => phaseCalls[key] ?? null),
        documentMs: documents.map((key) => documentMs[key] ?? null),
      }),
    ),
  };
}
