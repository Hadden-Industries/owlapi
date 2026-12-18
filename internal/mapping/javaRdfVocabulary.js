import {
  OWL_NAMESPACE as owl,
  OWL_VOCABULARY as O,
  RDF_NAMESPACE as rdf,
  RDF_VOCABULARY as R,
  RDFS_NAMESPACE as rdfs,
  RDFS_VOCABULARY as S,
  XSD_NAMESPACE as xsd,
  OWL_BUILT_IN_DATATYPES,
} from "../rdfjs/vocabulary.js";

// The compatible reader seeds the OWL datatype map plus the released
// legacy XSD names (including its historical gMonthYear spelling).
const datatypes = new Set([
  ...OWL_BUILT_IN_DATATYPES,
  S.Literal,
  ...[
    "ENTITIES",
    "ENTITY",
    "ID",
    "IDREF",
    "IDREFS",
    "NMTOKENS",
    "NOTATION",
    "QName",
    "anySimpleType",
    "anyType",
    "date",
    "duration",
    "gDay",
    "gMonth",
    "gMonthYear",
    "gYear",
    "gYearMonth",
    "time",
  ].map((s) => xsd + s),
]);
export const javaDataRange = (iri) => datatypes.has(iri);

// Match Java String.trim() for both matcher eligibility and the original
// selected string. The unsigned cardinality contract is checked separately.
export function javaIntegerLexicalForm(value) {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 32) start++;
  while (start < end && value.charCodeAt(end - 1) <= 32) end--;
  const lexical = value.slice(start, end);
  return /^[+-]?[0-9]+$/u.test(lexical) ? lexical : undefined;
}

const daml = "http://www.daml.org/2001/03/daml+oil#";
const drafts = [
  "http://www.w3.org/2006/12/owl11#",
  "http://www.w3.org/2006/12/owl2#",
];
const facets = [
  "fractionDigits",
  "length",
  "maxExclusive",
  "maxInclusive",
  "maxLength",
  "minExclusive",
  "minInclusive",
  "minLength",
  "pattern",
  "totalDigits",
];
function synonyms() {
  const table = new Map();
  function rename(from, mapping) {
    for (const [name, value] of Object.entries(mapping))
      table.set(from + name, value);
  }
  function move(from, to, names) {
    for (const name of names) table.set(from + name, to + name);
  }
  move(daml, owl, [
    "Class",
    "DatatypeProperty",
    "Nothing",
    "ObjectProperty",
    "Restriction",
    "Thing",
    "cardinality",
    "complementOf",
    "hasValue",
    "imports",
    "intersectionOf",
    "inverseOf",
    "maxCardinality",
    "minCardinality",
    "onProperty",
    "unionOf",
    "versionInfo",
  ]);
  move(daml, rdfs, ["comment", "domain", "label", "range", "subClassOf"]);
  rename(daml, {
    type: R.type,
    hasClass: O.someValuesFrom,
    toClass: O.allValuesFrom,
    hasClassQ: O.onClass,
    cardinalityQ: O.cardinality,
    maxCardinalityQ: O.maxCardinality,
    minCardinalityQ: O.minCardinality,
    samePropertyAs: O.equivalentProperty,
  });
  const aliases = {
    AntisymmetricProperty: O.AsymmetricProperty,
    DataRange: S.Datatype,
    DataRestriction: O.Restriction,
    ObjectRestriction: O.Restriction,
    FunctionalDataProperty: O.FunctionalProperty,
    FunctionalObjectProperty: O.FunctionalProperty,
    NegativeDataPropertyAssertion: O.NegativePropertyAssertion,
    NegativeObjectPropertyAssertion: O.NegativePropertyAssertion,
    cardinalityType: O.onClass,
    valuesFrom: O.onClass,
    dataComplementOf: O.complementOf,
    dataPropertyDomain: S.domain,
    objectPropertyDomain: S.domain,
    dataPropertyRange: S.range,
    objectPropertyRange: S.range,
    subDataPropertyOf: S.subPropertyOf,
    subObjectPropertyOf: S.subPropertyOf,
    disjointDataProperties: O.propertyDisjointWith,
    disjointObjectProperties: O.propertyDisjointWith,
    equivalentDataProperty: O.equivalentProperty,
    equivalentObjectProperty: O.equivalentProperty,
    object: O.annotatedTarget,
    predicate: O.annotatedProperty,
    subject: O.annotatedSource,
  };
  rename(owl, aliases);
  for (const prefix of [owl, ...drafts]) {
    move(prefix, xsd, facets);
    table.set(prefix + "langRange", rdf + "langRange");
  }
  // The historical namespaces use the short form of the vocabulary entry.
  // For Class the RDF Schema name wins. Do not follow a second alias.
  for (const prefix of drafts) {
    for (const value of [
      ...Object.values(O),
      ...Object.values(R),
      ...Object.values(S),
    ]) {
      if (value !== O.onProperties)
        table.set(prefix + value.slice(value.indexOf("#") + 1), value);
    }
    move(prefix, owl, [
      ...Object.keys(aliases).filter(
        (name) =>
          !["cardinalityType", "valuesFrom", "dataComplementOf"].includes(name),
      ),
      "SelfRestriction",
      "Individual",
      "declaredAs",
      "inverseObjectPropertyExpression",
      "propertyChain",
    ]);
    move(prefix, rdf, ["Description", "PlainLiteral"]);
    table.set(prefix + "Resource", rdfs + "Resource");
  }
  return table;
}
const names = synonyms();
export const javaSynonym = (iri) => names.get(iri) ?? iri;
export const javaTypePredicateAliases = Object.freeze(
  [...names]
    .filter(([alias, iri]) => iri === R.type && alias !== R.type)
    .map(([alias]) => alias),
);
