/** Use the same comparison across processes and between first load and reload. */
export function loadDifference(sample, expected) {
  if (sample.settings !== expected.settings) return "settings";
  if (
    sample.axioms !== expected.axioms ||
    sample.imports !== expected.imports ||
    sample.importCounts !== expected.importCounts
  )
    return "counts";
  return null;
}
