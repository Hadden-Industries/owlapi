import {
  comparisonIdentity,
  comparisonStageFailure,
} from "../owlapi-reference/comparison-evidence.mjs";

/** Hash only RDF descriptor fields, even when a parser adds private metadata. */
function statementIdentity(details, quad) {
  const terms = quad
    ? [quad.graph, quad.subject, quad.predicate, quad.object]
    : null;
  if (
    terms?.every(
      (term) =>
        typeof term?.termType === "string" && typeof term.value === "string",
    )
  ) {
    const text = (field) => (typeof field === "string" ? field : null);
    const term = ({ termType, value, datatype, language, direction }) =>
      termType === "Literal"
        ? [
            termType,
            value,
            text(datatype?.termType),
            text(datatype?.value),
            text(language),
            text(direction),
          ]
        : [termType, value];
    return comparisonIdentity(terms.map(term));
  }
  const { graph, subject, predicate, object } = details;
  return subject !== undefined &&
    predicate !== undefined &&
    object !== undefined
    ? comparisonIdentity([graph ?? "", subject, predicate, object])
    : null;
}

/** Project typed diagnostic fields only. Messages and source paths remain private. */
export function diagnosticIdentity({ category, details }, quad = details.quad) {
  const identifier = (value) =>
    typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_-]*$/u.test(value)
      ? value
      : null;
  return {
    category: identifier(category),
    severity: identifier(details.severity),
    statement: statementIdentity(details, quad),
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
      // The comparison report keeps only scalar fields from each error.
      ...diagnosticIdentity(failure, current?.quad),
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
