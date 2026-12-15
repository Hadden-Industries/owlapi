// These are byte fixtures. The original grouped inputs predate the rdf prefix
// and have no terminal newline. Later probes use all five prefixes and LF.
const originalPrefixes = `@prefix : <urn:roles:> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
`;

/** Prefix block from docs/designs/java-rdf-traversal/verification.md, including the final LF. */
export const prefixes =
  originalPrefixes +
  "@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .\n";

function turtle(id, findings, body, options = {}) {
  return {
    id,
    findings,
    text: prefixes + body + "\n",
    format: "turtle",
    ...options,
  };
}

const functional = ":q a owl:FunctionalProperty .";
const chain = ":h owl:propertyChainAxiom (:q :p) .";
const chainZ = ":z owl:propertyChainAxiom (:q :p) .";
const classC = ":C a owl:Class .";
const reserved = [
  "owl:onProperty a owl:ObjectProperty .",
  "owl:someValuesFrom a owl:ObjectProperty .",
];
const classes = [":i a owl:Class .", ":j a rdfs:Datatype ."];
const groupedSlots = [
  ":p a owl:DatatypeProperty .",
  ":spa owl:onProperty :p; owl:someValuesFrom :a .",
  ":q rdfs:domain :a .",
  ":sqt owl:onProperty :q,:t; owl:someValuesFrom :i .",
  ":sqa owl:onProperty :q; owl:someValuesFrom :a .",
  functional,
];

function grouped(extra) {
  const name = extra ? "groupZ" : "group";
  const body = extra
    ? [...groupedSlots, ":szi owl:onProperty :z; owl:someValuesFrom :i ."]
    : groupedSlots;
  const forward = `\n  ${reserved.join(" ")}\n  ${classes.join(" ")}\n${body.join("\n")}`;
  const reverse = [...reserved, ...classes, ...body].reverse().join("\n");
  return [forward, reverse].map((text, index) => ({
    id: `${name}-${index === 0 ? 0 : 2}`,
    findings: [],
    format: "turtle",
    text: originalPrefixes + text,
  }));
}

const classFirst = [
  ...reserved,
  classes[0],
  ":r rdfs:range xsd:string, :i .",
  classes[1],
  ...groupedSlots.map((row) => row.replace(":q,:t", ":t,:q")),
].join(" ");

const declaredDuplicates = [
  classes[0],
  ...["i", "i", "a", "a"].map(
    (filler, index) =>
      `:C${index} rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :${filler} ] .`,
  ),
  ":p a owl:ObjectProperty . :a a owl:Class .",
  ...[0, 1, 2, 3].map((index) => `:C${index} a owl:Class .`),
].join("\n");

const some =
  ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom xsd:string ] .";
const slot = ":s owl:onProperty :q; owl:someValuesFrom xsd:string .";
const minimum =
  ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:minCardinality 1 ] .";
const typedMinimum =
  'rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:minCardinality "1"^^xsd:nonNegativeInteger ] .';
const untypedSome =
  ":C rdfs:subClassOf [ owl:onProperty :q; owl:someValuesFrom xsd:string ] .";
const universal =
  ":C rdfs:subClassOf [ owl:onProperty :q; owl:allValuesFrom xsd:string ] .";
const typeFields =
  "a owl:Axiom; owl:annotatedSource :q; owl:annotatedProperty rdf:type; owl:annotatedTarget owl:FunctionalProperty";
const label = '; rdfs:label "hi" .';

// Keep named and anonymous reifiers apart. A preceding declaration can
// supply a last axiom even when the reified type has no eligible role yet.
function namedReifiers(reversed) {
  const statements = reversed ? [chain, functional] : [functional, chain];
  return [false, true].flatMap((prior) =>
    [false, true].map((labelled) => {
      const id =
        "E6-" +
        (prior ? "prior-" : "") +
        (labelled ? "label" : "no-label") +
        (reversed ? "-reversed" : "");
      const payload = ":a " + typeFields + (labelled ? label : " .");
      return turtle(
        id,
        ["E6"],
        [...(prior ? [classC] : []), ...statements, payload].join(" "),
        { listMarkers: 2 },
      );
    }),
  );
}

function sharedHead(order) {
  const [domainOwner, chainOwner] = order;
  const body = [
    ":q rdfs:range xsd:string . _:list rdf:first :q; rdf:rest (:p) .",
    ":z owl:propertyChainAxiom _:list . :q rdfs:domain :a .",
    `_:${domainOwner} a owl:Axiom; owl:annotatedSource :q; owl:annotatedProperty rdfs:domain; owl:annotatedTarget :a; rdfs:label "hi" .`,
    `_:${chainOwner} a owl:Axiom; owl:annotatedSource :z; owl:annotatedProperty owl:propertyChainAxiom; owl:annotatedTarget _:list; rdfs:label "test" .`,
  ].join(" ");
  // Only the tail uses collection syntax. Rio also marks the authored head.
  return turtle("E7-" + order, ["E7"], body + " ", {
    variable: true,
    listMarkers: 1,
    rioListMarkers: 2,
  });
}

function xmlMembers(first, second) {
  return (
    "<owl:AllDisjointProperties><owl:members rdf:parseType='Collection'>" +
    `<rdf:Description rdf:about='urn:roles:${first}'/><rdf:Description rdf:about='urn:roles:${second}'/>` +
    "</owl:members></owl:AllDisjointProperties>"
  );
}

const chainReifier =
  ':a a owl:Axiom; owl:annotatedSource :z; owl:annotatedProperty owl:propertyChainAxiom; owl:annotatedTarget (:q :p); rdfs:label "hi" .';
const declaration =
  ":a owl:annotatedSource :q; owl:annotatedProperty rdf:type; owl:annotatedTarget owl:ObjectProperty .";

// Thirteen pending subjects. The last event repeats an existing statement
// without adding a graph row. Preserve each occurrence and its position.
function finalHits(id, target) {
  const ranges = Array.from(
    { length: 11 },
    (_, index) => `:f${index} rdfs:range :${target} .`,
  );
  const body = [functional + " " + chainZ, ...ranges].join("\n");
  return Object.entries({
    none: "",
    f2: ranges[2],
    f10: ranges[10],
    q: functional,
  }).map(([hit, row]) =>
    turtle(`${id}-${hit}`, [id], row ? body + "\n" + row : body, {
      listMarkers: 2,
    }),
  );
}

/**
 * Ordered source documents for the twelve decisions in verification.md.
 * Findings trace the original review IDs. Controls can have no finding.
 * Variable cases need separate allocation histories. Optional listMarkers
 * counts additional native Turtle list-type callbacks (default zero), with
 * rioListMarkers supplied only when the Rio route differs.
 */
export const traversalCases = [
  ...grouped(false),
  ...grouped(true),
  turtle("collision", [], ":root a owl:Ontology . :C a owl:Class .", {
    preload: ["urn:roles:root"],
  }),
  turtle("E4-group", ["E4"], classFirst),
  {
    id: "declaredDuplicates",
    findings: [],
    format: "turtle",
    text: originalPrefixes + declaredDuplicates,
  },
  turtle(
    "E1",
    ["E1"],
    `:C rdfs:subClassOf [ owl:onProperty :q; owl:minQualifiedCardinality 1; owl:onDataRange xsd:string ] . ${untypedSome} ${universal} `,
  ),
  turtle(
    "E1-object",
    [],
    `:q a owl:ObjectProperty . ${untypedSome} ${universal}`,
  ),
  turtle("E2-J1", ["E2", "J1"], `:q rdfs:range :A . ${some} ${minimum}`),
  turtle(
    "E2-J1-nested",
    ["E2", "J1"],
    ":q rdfs:range :A . :C rdfs:subClassOf [ owl:onProperty :q; owl:someValuesFrom xsd:string ], [ owl:complementOf [ owl:onProperty :q; owl:minCardinality 1 ] ] .",
  ),
  turtle("E2-data", [], `${some} ${minimum}`),
  turtle("R1", ["R1"], `:q rdfs:range :i .\n${some}\n:B ${typedMinimum}`),
  turtle("R1-named", ["R1"], `:q rdfs:range :i .\n${slot}\n:B ${typedMinimum}`),
  turtle(
    "C1",
    ["C1"],
    `:q rdfs:range :C . ${classC}\n${some}\n:C ${typedMinimum}`,
  ),
  turtle(
    "C1-named",
    ["C1"],
    `:q a owl:ObjectProperty .\n${slot}\n:C ${typedMinimum}`,
  ),
  turtle(
    "E3",
    ["E3"],
    ":D owl:equivalentClass xsd:string . :s owl:onProperty :q; owl:someValuesFrom :D . :root a owl:Ontology; owl:imports :leaf; :q :root, :leaf .",
    { preload: ["urn:roles:leaf", "urn:roles:root"] },
  ),
  turtle(
    "E10-typed",
    ["E10"],
    `:q a owl:DatatypeProperty . ${some} :root a owl:Ontology; :q :x; rdfs:label "hi" .`,
  ),
  turtle(
    "E11-typed",
    ["E11"],
    "rdfs:subClassOf a owl:DatatypeProperty . :C rdfs:subClassOf [ a owl:Restriction; owl:onProperty rdfs:subClassOf; owl:someValuesFrom xsd:string ] . :root a owl:Ontology; rdfs:subClassOf :x .",
  ),
  turtle(
    "E4-typed",
    ["E4"],
    ":r rdfs:range xsd:string, owl:Thing . :q a owl:ObjectProperty, owl:FunctionalProperty . :C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom owl:Thing ] .",
  ),
  turtle(
    "E10",
    ["E10"],
    `:q a owl:DatatypeProperty . ${untypedSome} :root a owl:Ontology; :q :x; rdfs:label "hi" .`,
  ),
  turtle(
    "E11",
    ["E11"],
    "rdfs:subClassOf a owl:DatatypeProperty . :C rdfs:subClassOf [ owl:onProperty rdfs:subClassOf; owl:someValuesFrom xsd:string ] . :root a owl:Ontology; rdfs:subClassOf :x .",
  ),
  turtle(
    "E4",
    ["E4"],
    ":r rdfs:range xsd:string, owl:Thing . :q a owl:ObjectProperty . :q a owl:FunctionalProperty . :C rdfs:subClassOf [ owl:onProperty :q; owl:someValuesFrom owl:Thing ] . ",
  ),
  turtle(
    "J2-functional-first",
    ["J2"],
    ":A a owl:Class . :r rdfs:range xsd:string, :A . :q a owl:ObjectProperty, owl:FunctionalProperty . :C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :A ] .",
  ),
  turtle(
    "J2",
    ["J2"],
    ":A a owl:Class . :r rdfs:range xsd:string, :A . :q a owl:ObjectProperty . :C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :A ] . :q a owl:FunctionalProperty .",
  ),
  turtle(
    "R3",
    ["R3"],
    ":D a owl:Class, rdfs:Datatype . :U owl:equivalentClass :D . :C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :U ] .",
  ),
  turtle(
    "C2",
    ["C2"],
    ":p rdfs:range xsd:string, owl:Thing . :q a owl:ObjectProperty, owl:FunctionalProperty . :X rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom owl:Thing ] .",
  ),
  turtle(
    "E5-typed",
    ["E5"],
    ":q a owl:DatatypeProperty . :D rdfs:range xsd:string . :C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :D ] .",
  ),
  turtle(
    "J4-typed",
    ["J4"],
    ":A rdfs:range xsd:string . :q a owl:DatatypeProperty . :C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :A ] .",
  ),
  turtle(
    "E5",
    ["E5"],
    ":q a owl:DatatypeProperty . :D rdfs:range xsd:string . :C rdfs:subClassOf [ owl:onProperty :q; owl:someValuesFrom :D ] .",
  ),
  turtle(
    "J4",
    ["J4"],
    ":A rdfs:range xsd:string . :q a owl:DatatypeProperty . :C rdfs:subClassOf [ owl:onProperty :q; owl:someValuesFrom :A ] .",
  ),
  ...namedReifiers(false),
  ...namedReifiers(true),
  turtle("E6", ["E6"], `${functional} ${chain}\n[] ${typeFields} .`, {
    listMarkers: 2,
  }),
  turtle("C9", ["C9"], `${chain} ${functional}\n[] ${typeFields} .`, {
    listMarkers: 2,
  }),
  turtle(
    "R6",
    ["R6"],
    `:a a owl:Class . ${functional} ${chain}\n[] ${typeFields} .`,
    { listMarkers: 2 },
  ),
  turtle("J7", ["J7"], `${classC} ${chain} ${functional}\n[] ${typeFields} .`, {
    listMarkers: 2,
  }),
  turtle(
    "J7-label",
    ["J7"],
    `${classC} ${chain} ${functional}\n[] ${typeFields}${label}`,
    { listMarkers: 2 },
  ),
  sharedHead("xy"),
  sharedHead("yx"),
  turtle(
    "J8",
    ["J8"],
    `:r a owl:ObjectProperty . :q a owl:DatatypeProperty . ${functional} :a ${typeFields}${label}  :m a owl:AllDisjointProperties; owl:members (:r :q) .`,
    { listMarkers: 2 },
  ),
  turtle(
    "E8",
    ["E8", "C10"],
    ":r a owl:ObjectProperty . _:y a owl:AllDisjointProperties; owl:members (:r :q) . _:x a owl:AllDisjointProperties; owl:members (:q :p) .",
    { variable: true, listMarkers: 4 },
  ),
  turtle(
    "E8-generated-turtle",
    ["E8"],
    ":r a owl:ObjectProperty . [ a owl:AllDisjointProperties; owl:members (:r :q) ] . [ a owl:AllDisjointProperties; owl:members (:q :p) ] .",
    { variable: true, listMarkers: 4 },
  ),
  {
    id: "E8-generated-rdfxml",
    findings: ["E8"],
    format: "rdfxml",
    variable: true,
    text:
      "<rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#' xmlns:owl='http://www.w3.org/2002/07/owl#'>" +
      "<owl:ObjectProperty rdf:about='urn:roles:r'/>" +
      xmlMembers("r", "q") +
      xmlMembers("q", "p") +
      "</rdf:RDF>",
  },
  turtle(
    "J9",
    ["J9"],
    ":r a owl:ObjectProperty . :z a owl:AllDisjointProperties; owl:members (:r :q) . :h a owl:AllDisjointProperties; owl:members (:q :s) .",
    { listMarkers: 4 },
  ),
  ...["sameAs", "differentFrom"].map((predicate) =>
    turtle(
      "E9-" + predicate,
      ["E9"],
      `:a a owl:ObjectProperty . :q owl:${predicate} :p . :a owl:propertyChainAxiom (:q :p) . :q rdfs:range xsd:string; a owl:FunctionalProperty .`,
      { listMarkers: 2 },
    ),
  ),
  turtle(
    "J5-transitive",
    ["J5", "R4"],
    `:a a owl:TransitiveProperty .\n${functional} :a owl:propertyChainAxiom (:q :p) .`,
    { listMarkers: 2 },
  ),
  turtle(
    "J5-sameAs",
    ["J5", "C8"],
    `:a owl:sameAs :b .\n${functional} :a owl:propertyChainAxiom (:q :p) .`,
    { listMarkers: 2 },
  ),
  ...[
    "onClass",
    "onDataRange",
    "onProperty",
    "someValuesFrom",
    "allValuesFrom",
  ].map((predicate) =>
    turtle(
      "J3-" + predicate,
      ["J3"],
      `owl:${predicate} a owl:ObjectProperty, owl:DatatypeProperty . :s owl:${predicate} :a . [] a owl:Axiom; owl:annotatedSource :s; owl:annotatedProperty owl:${predicate}; owl:annotatedTarget :a; rdfs:label "test" .`,
    ),
  ),
  turtle("J6", ["J6"], `${functional} ${chainZ} ${chainReifier}`, {
    listMarkers: 4,
  }),
  turtle("J6-reversed", ["J6"], `${chainReifier} ${chainZ} ${functional}`, {
    listMarkers: 4,
  }),
  turtle(
    "J6-anonymous",
    ["J6"],
    `${chainZ} [] a owl:Axiom; owl:annotatedSource :z; owl:annotatedProperty owl:propertyChainAxiom; owl:annotatedTarget (:q :p); rdfs:label "chain" . ${functional}`,
    { listMarkers: 4 },
  ),
  turtle("declaration-single", [], declaration),
  turtle(
    "declaration-repeat",
    [],
    declaration + " :a owl:annotatedTarget owl:ObjectProperty .",
  ),
  ...finalHits("J10", "C"),
  ...finalHits("R5", "i"),
];
