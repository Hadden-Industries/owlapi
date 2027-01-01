import assert from "node:assert/strict";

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
