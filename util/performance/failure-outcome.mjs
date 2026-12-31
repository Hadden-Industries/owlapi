import {
  comparisonIdentity,
  comparisonStageFailure,
} from "../owlapi-reference/comparison-evidence.mjs";

/** Project typed diagnostic fields only. Messages and source paths remain private. */
export function diagnosticIdentity({ category, details }) {
  const identifier = (value) =>
    typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_-]*$/u.test(value)
      ? value
      : null;
  return {
    category: identifier(category),
    severity: identifier(details.severity),
    // Keep the exact lexical RDF terms in the hash only, including the graph.
    statement:
      details.subject !== undefined &&
      details.predicate !== undefined &&
      details.object !== undefined
        ? comparisonIdentity([
            details.graph ?? "",
            details.subject,
            details.predicate,
            details.object,
          ])
        : null,
    reason: identifier(details.reason),
    resource: identifier(details.resource),
    termType: identifier(details.termType),
    limit: Number.isFinite(details.limit) ? details.limit : null,
    observed: Number.isFinite(details.observed) ? details.observed : null,
    line: Number.isFinite(details.line) ? details.line : null,
    column: Number.isFinite(details.column) ? details.column : null,
  };
}

/** Bind the failure and its ordered diagnostics without publishing their text. */
export function failureOutcome(status, phase, error) {
  // Retain parser-specific causes too, with the shared eight-cause bound.
  const seen = new Set();
  function classify(current, depth = 0) {
    if (depth > 8 || seen.has(current)) return "truncated";
    seen.add(current);
    const failure = comparisonStageFailure(phase, current);
    const result = {
      ...diagnosticIdentity(failure),
      parserFailures: failure.parserFailures
        ? current.errors.map((item) => classify(item, depth + 1))
        : null,
      cause:
        current?.cause === undefined || current.cause === null
          ? null
          : classify(current.cause, depth + 1),
    };
    seen.delete(current);
    return result;
  }
  return {
    status,
    outcome: comparisonIdentity({
      status,
      phase,
      failure: classify(error),
    }),
  };
}
