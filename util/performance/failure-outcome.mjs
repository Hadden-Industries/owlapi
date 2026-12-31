import {
  comparisonIdentity,
  comparisonStageFailure,
} from "../owlapi-reference/comparison-evidence.mjs";

// Messages, IRIs and RDF terms can contain machine-local document locations.
function classification({ category, details }) {
  const identifier = (value) =>
    typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_-]*$/u.test(value)
      ? value
      : null;
  return {
    category: identifier(category),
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
  const failure = comparisonStageFailure(phase, error);
  return {
    status,
    outcome: comparisonIdentity({
      status,
      phase,
      failure: classification(failure),
      parserFailures: failure.parserFailures?.map(classification) ?? null,
      causes: failure.causes?.map(classification) ?? [],
      causesTruncated: failure.causesTruncated ?? false,
    }),
  };
}
