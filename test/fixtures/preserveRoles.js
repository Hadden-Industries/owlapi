/** Turtle examples shared by the public replay suite and the independent role checks. */
export const prefixes = `@prefix : <urn:roles:> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .`;

// These named rows are property assertions in the source. Keep them available
// for profile assessment even when their structural role hints disagree.
export const header = `
owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
:p a owl:DatatypeProperty . :r a owl:ObjectProperty .
:s0 owl:onProperty :p; owl:someValuesFrom :b .
:s1 owl:onProperty :r; owl:someValuesFrom :b .
:q a owl:FunctionalProperty . :sq owl:onProperty :q; owl:someValuesFrom :b .`;
export const domain =
  ":h rdfs:domain :b . :z owl:onProperty :h; owl:someValuesFrom xsd:string .";
export const other =
  ":i a owl:Class . :sh owl:onProperty :h; owl:someValuesFrom :i .";
export const equivalence = ":a owl:equivalentClass :b .";
export const dataRange =
  ":h rdfs:range :b . :z owl:onProperty :h; owl:someValuesFrom xsd:string .";
export const competing = [
  ":ski owl:onProperty :k; owl:someValuesFrom :i .",
  ":skj owl:onProperty :k; owl:someValuesFrom :j .",
];
export const range = `${header}
  :t owl:onProperty :q,:v; owl:someValuesFrom xsd:string .
  :i a owl:Class . :j a rdfs:Datatype . :k rdfs:range :a .`;
export const groups = [
  ":u owl:onProperty :p,:q; owl:someValuesFrom :a .",
  ":v owl:onProperty :r,:q; owl:someValuesFrom :a .",
];

export const declarations = `
  owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
  :i a owl:Class . :j a rdfs:Datatype .`;
export const rangeConsumer = ":swv owl:onProperty :w; owl:someValuesFrom :v .";

// Preserve the distinction between an absent field and an own property
// set to undefined. Only the engine's call stack varies between readers.
export function roleRefusal(error) {
  return Object.fromEntries(
    Object.getOwnPropertyNames(error)
      .filter((field) => field !== "stack")
      .map((field) => [field, error[field]]),
  );
}

/** Reorder whole Turtle statements. The fixtures keep each collection and blank node intact. */
export function orders(base, rows) {
  const full = [base, ...rows].join("\n");
  const reversed = full
    .trim()
    .split(/\s+\.\s*/u)
    .filter(Boolean)
    .toReversed();
  return [
    full,
    [base, ...rows.toReversed()].join("\n"),
    reversed.join(" .\n") + " .",
  ];
}

export const dormant = [
  ":p rdfs:domain :a .",
  ":g1 owl:onProperty :q; owl:someValuesFrom :a,:b,xsd:string .",
  ":g2 owl:onProperty :p; owl:someValuesFrom :b .",
  ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
  ":g4 owl:onProperty :s; owl:someValuesFrom :a .",
];
export const blocked = [
  ":spc owl:onProperty :p; owl:someValuesFrom :c .",
  ":src owl:onProperty :r; owl:someValuesFrom :c .",
  ":skc owl:onProperty :k; owl:someValuesFrom :c .",
  ":k rdfs:domain :b .",
  equivalence,
  ":spa owl:onProperty :p; owl:someValuesFrom :a .",
];

/** Ordinary named uses in a chain, with one subproperty link per step. */
export function propertyChain(width) {
  return Array.from({ length: width }, (_, index) => [
    `:p${index} rdfs:subPropertyOf :q${index} .`,
    `:x${index} owl:onProperty :q${index}; owl:someValuesFrom :f${index} .`,
    `:y${index} owl:onProperty :p${index + 1}; owl:someValuesFrom :f${index} .`,
  ]).flat();
}

export const booleanChain = [
  ":h a owl:ObjectProperty .",
  ":X rdfs:subClassOf [ owl:onProperty :h; owl:someValuesFrom [ owl:unionOf (:f3 :d) ] ] .",
  ":p0 a owl:DatatypeProperty .",
  ":q3 a owl:FunctionalProperty .",
  ...propertyChain(4),
];

export const disjointGroup = ":g owl:onProperty :k; owl:someValuesFrom :a,:b .";
export const indirectBooleanSupplier = [
  ":p1 a owl:DatatypeProperty .",
  ":t owl:onProperty :hh; owl:someValuesFrom :i .",
  ":hh rdfs:subPropertyOf :h .",
];

/** The union depends on the last already linked filler. Keep the list order. */
export function tailBooleanChain(width, grouped = true) {
  return [
    ...(grouped ? [disjointGroup] : []),
    ":p0 a owl:DatatypeProperty .",
    `:p${width} a owl:FunctionalProperty .`,
    ...propertyChain(width),
    `:h rdfs:subPropertyOf :p${width} .`,
    `:X rdfs:subClassOf [ owl:onProperty :h; owl:someValuesFrom [ owl:unionOf (:f${width - 1} :d) ] ] .`,
  ];
}

export const builtinUse = [
  ":k a owl:FunctionalProperty .",
  ...competing,
  "xsd:string owl:equivalentClass :j .",
];
export const competingSupplier = ":c a owl:Class; owl:equivalentClass :i .";
export const independentRange = ":k rdfs:range xsd:integer .";
export const independentComponent = [
  ":k rdfs:subPropertyOf :r .",
  ":t owl:onProperty :r; owl:someValuesFrom xsd:integer .",
];

export const corrections = [
  {
    name: "Boolean component",
    rows: booleanChain,
    prepend: true,
    extra: disjointGroup,
    swap: [14, 15],
  },
  {
    name: "withdrawn output",
    rows: dormant,
    extra: ":q a owl:DatatypeProperty .",
    swap: [2, 3],
  },
  {
    name: "built-in datatype",
    rows: builtinUse,
    extra: ':e rdfs:label "test" .',
    swap: [1, 2],
  },
];

/** Add just the requested fact. Preserve statement boundaries inside anonymous expressions. */
export function pairedInputs(
  { rows, extra, swap: [i, j], prepend },
  augmented,
) {
  const withExtra = (statements) =>
    !augmented
      ? statements
      : prepend
        ? [extra, ...statements]
        : [...statements, extra];
  const swapped = rows.with(i, rows[j]).with(j, rows[i]);
  return [
    ...orders(declarations, withExtra(rows)),
    [declarations, ...withExtra(swapped)].join("\n"),
    [declarations, ...withExtra(rows), rows[i]].join("\n"),
  ];
}

/** Bind the real public loader of a selected revision to the same strings and byte boundaries. */
export function preserveReader({
  OWLManager,
  StreamDocumentSource,
  StringDocumentSource,
}) {
  return function read(
    body,
    stream,
    manager = OWLManager.createOWLOntologyManager(),
  ) {
    const text = prefixes + "\n" + body;
    const options = { format: "turtle" };
    const source = stream
      ? new StreamDocumentSource(function* () {
          const bytes = new TextEncoder().encode(text);
          for (let offset = 0; offset < bytes.length; offset += 7)
            yield bytes.subarray(offset, offset + 7);
        }, options)
      : new StringDocumentSource(text, options);
    return manager.loadOntologyFromOntologyDocument(source, {
      parsingMode: "preserve",
    });
  };
}
