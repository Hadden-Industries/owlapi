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

const blankReference = (value) => [rdfBlank, value];
/** Project public RDF descriptors without retaining parser metadata. */
export function rdfTerm(term, blank = blankReference) {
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

// Resource-only diagnostic slots expose term.value without termType. The
// parser resolves named IRIs before reporting them. Mirror its scheme rule
// here so a measured package never depends on checkout parser internals.
function resource(value, blank) {
  if (typeof value !== "string") return null;
  return /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(value) ? value : blank(value);
}

function statement(category, details, blank) {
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
  if (
    category === "RDF_UNDECLARED_ANNOTATION_PROPERTY" ||
    category === "RDF_DETACHED_SUBCLASS_ANNOTATION"
  )
    return ["subject", resource(subject, blank)];
  if (category === "RDF_REPEATED_CLASS_EXPRESSION_ANNOTATION")
    return ["annotation", resource(subject, blank), text(predicate)];
  if (category === "RDF_OWL_FULL_OBJECT_PROPERTY_LITERAL")
    return ["literal", resource(subject, blank), text(predicate), text(object)];
  const syntax = category === "OWL_SYNTAX_ERROR";
  if ([subject, predicate, object].every((value) => typeof value === "string"))
    // The strict object-property refusal exposes a resource subject but
    // a literal object, even when its spelling resembles a blank label.
    return [
      "lexical",
      text(graph),
      syntax ? resource(subject, blank) : subject,
      predicate,
      object,
    ];
  if (!syntax) return null;
  if (
    (details.reason === "RDF_AMBIGUOUS_PROPERTY_ROLE" ||
      details.reason === "RDF_INCOMPATIBLE_PROPERTY_ROLES") &&
    Array.isArray(details.properties)
  )
    // Preserve endpoint order for directional relations such as subPropertyOf.
    return [
      "properties",
      details.properties.map((value) => resource(value, blank)),
    ];
  if (
    typeof predicate === "string" &&
    subject === undefined &&
    object === undefined
  )
    return ["predicate", predicate];
  return null;
}

/** Only these structured facts enter the private digest. Generic error IRIs
 * may describe input paths, unlike typed import IRIs or RDF recovery facts. */
export function diagnosticIdentity(category, details, blank = blankReference) {
  return [
    "diagnostic",
    identifier(category),
    identifier(details.severity),
    statement(category, details, blank),
    identifier(details.reason),
    identifier(details.resource),
    identifier(details.termType),
    number(details.limit),
    number(details.observed),
    number(details.line),
    number(details.column),
    resource(details.selectedOntologyIRI, blank),
    list(details.candidateOntologyIRIs, (value) => resource(value, blank)),
    category === "RDFXML_STRAY_ATTRIBUTE_SKIPPED"
      ? text(details.attribute)
      : null,
    category === "RDF_LIST_NON_NIL_TERMINATOR"
      ? resource(details.terminator, blank)
      : null,
    category === "RDF_OWL_FULL_DATA_PROPERTY_RANGE_AS_CLASS" ||
    (category === "OWL_SYNTAX_ERROR" &&
      typeof details.property === "string" &&
      typeof details.range === "string")
      ? [resource(details.property, blank), resource(details.range, blank)]
      : null,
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
