import { compareTraversalOutcomes as same } from "./java-traversal-comparison.mjs";

const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const owl = "http://www.w3.org/2002/07/owl#";
const graph = { termType: "DefaultGraph", value: "" };
const named = (value) => ({ termType: "NamedNode", value });
const functional = {
  subject: named("urn:roles:q"),
  predicate: named(rdf + "type"),
  object: named(owl + "FunctionalProperty"),
};
const merge = {
  code: "RDF_DATASET_GRAPHS_MERGED",
  message: "RDF graph membership was removed by the merge policy",
  severity: "warning",
  sourceGraphCount: 1,
};

export const mergeDiagnosticMatches = (diagnostic) => same(diagnostic, merge);

function pendingWarning({ subject, predicate, object }) {
  const significant =
    predicate.value.startsWith(owl) ||
    predicate.value.startsWith("http://www.w3.org/2000/01/rdf-schema#") ||
    ["type", "first", "rest"].some((local) => predicate.value === rdf + local);
  return {
    code: significant ? "RDF_UNCONSUMED_OWL_TRIPLE" : "RDF_UNCONSUMED_TRIPLE",
    graph: "",
    subject: subject.value,
    predicate: predicate.value,
    object: object.value,
    quad: { graph, subject, predicate, object },
  };
}

// The signed dual declarations have no deciding range, characteristic or
// related property. A later object assertion does not change precedence.
// In the disjoint lists an object use establishes a role unless it is
// itself a recovery over declared data. Data members are local uses. Collect
// the object evidence before checking data, independent of axiom order.
function* categoryWarnings(axioms) {
  const data = new Set(),
    objects = new Set();
  for (const [kind, entity] of axioms) {
    if (kind !== "OWLDeclarationAxiom") continue;
    if (entity[0] === "OWLDataProperty") data.add(entity[1][1]);
    if (entity[0] === "OWLObjectProperty") objects.add(entity[1][1]);
  }
  for (const iri of data) {
    if (objects.has(iri))
      yield {
        code: "RDF_PROPERTY_CATEGORY_PUNNING",
        declaredCategories: ["data", "object"],
        evidence: "precedence",
        iri,
        resolvedCategory: "data",
      };
  }
  const reuse = (iri, existing, requestedCategory) => ({
    code: "RDF_PROPERTY_CATEGORY_REUSE",
    existingCategories: [existing],
    iri,
    requestedCategory,
  });
  for (const [kind, operands] of axioms) {
    if (kind !== "OWLDisjointObjectPropertiesAxiom") continue;
    for (const [type, term] of operands) {
      if (type !== "OWLObjectProperty") continue;
      if (data.has(term[1])) yield reuse(term[1], "data", "object");
      else objects.add(term[1]);
    }
  }
  for (const [kind, operands] of axioms) {
    if (kind !== "OWLDisjointDataPropertiesAxiom") continue;
    for (const [type, term] of operands) {
      if (
        type === "OWLDataProperty" &&
        objects.has(term[1]) &&
        !data.has(term[1])
      )
        yield reuse(term[1], "object", "data");
    }
  }
}

/** JS document diagnostics for the single-source, merged traversal corpus.
 * The released model is compared separately. Within one observation the
 * diagnostic and metadata must identify the very same local RDF terms.
 */
export function diagnosticsAgree(entry, actual) {
  const { diagnostics, unparsed, axioms } = actual;
  const grouped = entry.request.id.startsWith("group");
  if (actual.failure) return !grouped && diagnostics === undefined;
  if (
    !Array.isArray(diagnostics) ||
    !mergeDiagnosticMatches(diagnostics[0]) ||
    !Array.isArray(unparsed) ||
    !Array.isArray(axioms)
  )
    return false;
  if (grouped && !same(unparsed, [functional])) return false;
  if (entry.mode.startsWith("quiet")) return diagnostics.length === 1;

  const expected = [
    ...unparsed.map(pendingWarning),
    ...categoryWarnings(axioms),
  ];
  if (expected.length !== diagnostics.length - 1) return false;
  for (const warning of diagnostics.slice(1)) {
    if (
      warning?.severity !== "warning" ||
      typeof warning.message !== "string" ||
      !warning.message.trim()
    )
      return false;
    const index = expected.findIndex((payload) =>
      Object.entries(payload).every(([key, value]) =>
        same(warning[key], value),
      ),
    );
    if (index < 0) return false;
    expected.splice(index, 1);
  }
  return true;
}
