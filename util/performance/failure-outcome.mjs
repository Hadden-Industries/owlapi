import {
  comparisonIdentity,
  comparisonStageFailure,
} from "../owlapi-reference/comparison-evidence.mjs";

const text = (value) => (typeof value === "string" ? value : null);
const number = (value) => (Number.isFinite(value) ? value : null);
const identifier = (value) =>
  typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_-]*$/u.test(value)
    ? value
    : null;
const list = (values, project) =>
  Array.isArray(values) ? values.map(project) : null;

// Use a private tag so arbitrary lexical strings cannot become references.
export const rdfBlank = Symbol("BlankNode");

/** Project public RDF descriptors without retaining parser metadata. */
export function rdfTerm(term, blank = (value) => [rdfBlank, value]) {
  const { termType, value, datatype, language, direction } = term ?? {};
  if (typeof termType !== "string" || typeof value !== "string") return null;
  if (termType === "BlankNode") return blank(value);
  return termType === "Literal"
    ? [
        termType,
        value,
        text(datatype?.termType),
        text(datatype?.value),
        text(language),
        text(direction),
      ]
    : [termType, value];
}

function statement(details, blank) {
  const { quad, graph, subject, predicate, object } = details;
  if (quad) {
    const terms = [quad.graph, quad.subject, quad.predicate, quad.object];
    // A discarded partial descriptor must not allocate a blank number.
    if (
      terms.every(
        (term) =>
          typeof term?.termType === "string" && typeof term.value === "string",
      )
    )
      return terms.map((term) => rdfTerm(term, blank));
  }
  return [subject, predicate, object].every(
    (value) => typeof value === "string",
  )
    ? ["lexical", text(graph), subject, predicate, object]
    : null;
}

/** Only these structured facts enter the private digest. Generic error IRIs
 * may describe input paths, unlike typed import IRIs or RDF recovery facts. */
export function diagnosticIdentity(category, details, blank) {
  return [
    "diagnostic",
    identifier(category),
    identifier(details.severity),
    statement(details, blank),
    identifier(details.reason),
    identifier(details.resource),
    identifier(details.termType),
    number(details.limit),
    number(details.observed),
    number(details.line),
    number(details.column),
    text(details.selectedOntologyIRI),
    list(details.candidateOntologyIRIs, text),
    text(details.subProperty),
    text(details.superProperty),
    text(details.importIRI?.value),
    text(details.documentIRI?.value),
    identifier(category)?.startsWith("RDF_") ? text(details.iri) : null,
    list(details.declaredCategories, identifier),
    list(details.existingCategories, identifier),
    list(details.propertyCategories, identifier),
    identifier(details.requestedCategory),
    identifier(details.resolvedCategory),
    identifier(details.evidence),
    number(details.graphCount),
    number(details.ignoredGraphCount),
    number(details.ignoredQuadCount),
    number(details.sourceGraphCount),
    rdfTerm(details.selectedGraph, blank),
  ];
}

/** Bind the failure and its ordered diagnostics without publishing their text. */
export function failureOutcome(status, phase, error) {
  // Retain parser-specific causes too, with the shared eight-cause bound.
  const seen = new Set();
  const documents = new Map();
  function classify(current, depth = 0, parentDocument = null) {
    if (depth > 8 || seen.has(current)) return "truncated";
    seen.add(current);
    const failure = comparisonStageFailure(phase, current);
    const document = text(current?.documentIRI?.value) ?? parentDocument;
    if (!documents.has(document)) documents.set(document, new Map());
    const labels = documents.get(document);
    const blank = (value) => {
      if (!labels.has(value)) labels.set(value, labels.size);
      return ["BlankNode", labels.get(value)];
    };
    const result = {
      diagnostic: diagnosticIdentity(failure.category, current ?? {}, blank),
      parserFailures: failure.parserFailures
        ? current.errors.map((item) => classify(item, depth + 1, document))
        : null,
      cause:
        current?.cause === undefined || current.cause === null
          ? null
          : classify(current.cause, depth + 1, document),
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
