// Locations belong to individual statements. Read an optional provider
// record only when it can enter the selected graph and produce a diagnostic.
const fields = [
  ["column", 1],
  ["line", 1],
  ["offset", 0],
];

export function snapshotQuadSourceLocation(quad, configuration, source = quad) {
  if (configuration) {
    if (
      !configuration.sourceLocations ||
      (configuration.parsingMode === "compatible" &&
        !configuration.collectWarnings)
    )
      return undefined;
    if (
      configuration.rdfDatasetGraphPolicy === "defaultGraphOnly" &&
      quad.graph.termType !== "DefaultGraph"
    )
      return undefined;
    if (
      configuration.rdfDatasetGraphPolicy === "selectGraph" &&
      !quad.graph.equals(configuration.selectedGraph)
    )
      return undefined;
  }
  const location = source.sourceLocation;
  if (!location || typeof location !== "object") return undefined;
  const snapshot = {};
  for (const [field, minimum] of fields) {
    const value = location[field];
    if (Number.isSafeInteger(value) && value >= minimum)
      snapshot[field] = value;
  }
  return Object.keys(snapshot).length ? Object.freeze(snapshot) : undefined;
}
