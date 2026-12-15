import { expect, test } from "@jest/globals";
import { verifyAllocationHistory } from "./java-traversal-history.mjs";

const start = 2147483647;
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const xml = "org.semanticweb.owlapi.rdf.rdfxml.parser.RDFXMLParser";
const turtle = "org.semanticweb.owlapi.rdf.turtle.parser.TurtleOntologyParser";
const automatic = [
  xml,
  "org.semanticweb.owlapi.owlxml.parser.OWLXMLParser",
  "org.semanticweb.owlapi.functional.parser.OWLFunctionalSyntaxOWLParser",
  "org.semanticweb.owlapi.rio.RioParserImpl",
];
const first = {
  id: "E8-generated-turtle",
  launch: "E8-generated-turtle-explicit-true-0-trace",
  traced: true,
  requestedFormat: "turtle",
  attemptedParsers: [turtle],
  rioHistory: null,
  failure: null,
  retry: null,
  ordinal: 0,
  nodeIdBefore: start,
  nodeIdAfter: start + 6,
};

test("the first generated observation cannot be a warm result relabelled as cold", () => {
  const second = {
    ...first,
    ordinal: 1,
    nodeIdBefore: start + 6,
    nodeIdAfter: start + 12,
  };
  const check = (row, previous) =>
    verifyAllocationHistory(row, previous, "turtle", true);
  check(first);
  check(second, first);
  expect(() => check({ ...second, ordinal: 0 })).toThrow();
  expect(() => check(second)).toThrow();
  expect(() => check(second, { ...first, launch: "other" })).toThrow();
  expect(() => check(second, { ...first, nodeIdAfter: start + 5 })).toThrow();
  expect(() => check({ ...first, nodeIdBefore: undefined })).toThrow();
  expect(() => check({ ...first, nodeIdAfter: start + 7 })).toThrow();
  expect(() => check({ ...first, attemptedParsers: [xml, turtle] })).toThrow();
});

test.each([
  ["E8-generated-rdfxml", "auto", "rdfxml", [xml], 6],
  ["E8-generated-rdfxml", "rdfxml", "rdfxml", [xml], 6],
  ["E8", "turtle", "turtle", [turtle], 4],
  ["E7-xy", "turtle", "turtle", [turtle], 1],
  ["J10-f2", "turtle", "turtle", [turtle], 2],
  ["E4-typed", "turtle", "turtle", [turtle], 1],
  ["E10-typed", "turtle", "turtle", [turtle], 1],
  ["E11-typed", "turtle", "turtle", [turtle], 1],
  ["J2-functional-first", "turtle", "turtle", [turtle], 1],
  ["collision", "auto", "turtle", automatic, 0],
])(
  "%s %s binds all attempts and the actual counter delta",
  (id, requestedFormat, syntax, attemptedParsers, allocated) => {
    const row = {
      ...first,
      id,
      requestedFormat,
      attemptedParsers,
      nodeIdAfter: start + allocated,
      rioHistory:
        requestedFormat === "auto" && syntax === "turtle"
          ? {
              preserveBNodeIDs: false,
              statements: [
                [null, rdf + "type", null],
                [null, rdf + "type", null],
              ],
            }
          : null,
      tripleCount: 2,
    };
    const verify = (changes) =>
      verifyAllocationHistory({ ...row, ...changes }, undefined, syntax, true);
    verify({});
    expect(() =>
      verify({ attemptedParsers: attemptedParsers.slice(1) }),
    ).toThrow();
    expect(() =>
      verify({ attemptedParsers: [xml, ...attemptedParsers] }),
    ).toThrow();
    expect(() => verify({ nodeIdAfter: row.nodeIdAfter + 1 })).toThrow();
    const raw = {
      ...row,
      traced: false,
      attemptedParsers: [],
      rioHistory: null,
    };
    verifyAllocationHistory(raw, undefined, syntax, false);
    expect(() =>
      verifyAllocationHistory(
        { ...raw, attemptedParsers },
        undefined,
        syntax,
        false,
      ),
    ).toThrow();
    expect(() =>
      verifyAllocationHistory(
        { ...raw, nodeIdBefore: start + 1 },
        undefined,
        syntax,
        false,
      ),
    ).toThrow();
  },
);

const owl = "http://www.w3.org/2002/07/owl#";
const generated = "61594ce909de47fd93cbfbec5322d08f";
const labelled = "genid-abe80633a07d452da5527bc5ef10e170";

// Two ordinary RDF4J lists. Generated owners use the same counter as
// generated cells. Authored owners use the parser's separate prefix.
function members(owner, a, b) {
  return [
    [owner, rdf + "type", null],
    [owner, owl + "members", a],
    [a, rdf + "first", null],
    [a, rdf + "rest", b],
    [b, rdf + "first", null],
    [b, rdf + "rest", null],
  ];
}

function rioRow(id, statements) {
  return {
    ...first,
    id,
    requestedFormat: "auto",
    attemptedParsers: automatic,
    nodeIdAfter: start,
    tripleCount: 17,
    rioHistory: { preserveBNodeIDs: false, statements },
  };
}

// The final repeated type is a real callback. Rio supplies 18 statements
// and the OWL consumer adds two list markers to its reported count.
function repeatedType(offset = 0, prefix = generated) {
  const head = prefix + (offset + 1);
  const tail = prefix + (offset + 2);
  const type = [null, rdf + "type", null];
  return {
    ...rioRow("J10-q", [
      type,
      [null, owl + "propertyChainAxiom", head],
      [head, rdf + "first", null],
      [head, rdf + "rest", tail],
      [tail, rdf + "first", null],
      [tail, rdf + "rest", null],
      ...Array(11).fill([
        null,
        "http://www.w3.org/2000/01/rdf-schema#range",
        null,
      ]),
      type,
    ]),
    tripleCount: 20,
  };
}

test("fixed Rio histories require the exact repeat, list references and callback count", () => {
  const row = repeatedType();
  const verify = (statements, tripleCount = 20) =>
    verifyAllocationHistory(
      { ...row, tripleCount, rioHistory: { ...row.rioHistory, statements } },
      undefined,
      "turtle",
      true,
    );
  const { statements } = row.rioHistory;
  verify(statements);
  expect(() => verify([])).toThrow();
  expect(() => verify(statements.slice(0, -1), 19)).toThrow();
  expect(() => verify(statements, 18)).toThrow();
  expect(() => verify(statements.toReversed())).toThrow();
  expect(() => verify(statements.with(-1, statements.at(-2)))).toThrow();
  expect(() =>
    verify(statements.with(1, [null, owl + "propertyChainAxiom", null])),
  ).toThrow();
  expect(() =>
    verify(statements.with(3, [generated + 1, rdf + "rest", generated + 1])),
  ).toThrow();
  expect(() => verify(repeatedType(2).rioHistory.statements)).toThrow();
});

test("fixed Rio IDs continue from the actual preceding rows, including native reads", () => {
  const firstHit = repeatedType();
  const secondHit = { ...repeatedType(2), ordinal: 1 };
  const native = {
    ...firstHit,
    requestedFormat: "turtle",
    attemptedParsers: [turtle],
    rioHistory: null,
    nodeIdAfter: start + 2,
    ordinal: 2,
  };
  const verify = (r, prev) => verifyAllocationHistory(r, prev, "turtle", true);
  verify(firstHit);
  verify(secondHit, firstHit);
  verify(native, secondHit);
  const next = (n, prefix) => ({
    ...repeatedType(n, prefix),
    ordinal: 3,
    nodeIdBefore: start + 2,
    nodeIdAfter: start + 2,
  });
  verify(next(4), native);
  expect(() => verify(next(2), native)).toThrow();
  expect(() => verify(next(4, "a".repeat(32)), native)).toThrow();
  expect(() => verify(next(4), { ...native })).toThrow();
});

test("Rio records both prefixes, actual references and generated cell order independently of NodeID", () => {
  const statements = [
    [null, rdf + "type", null],
    ...members(labelled + "2-y", generated + 1, generated + 2),
    ...members(labelled + "2-x", generated + 3, generated + 4),
  ];
  const row = rioRow("E8", statements);
  const verify = (history) =>
    verifyAllocationHistory(
      { ...row, rioHistory: history },
      undefined,
      "turtle",
      true,
    );
  verify(row.rioHistory);
  expect(() => verify(null)).toThrow();
  expect(() => verify({ ...row.rioHistory, preserveBNodeIDs: true })).toThrow();
  for (const [index, slot, id] of [
    [1, 0, "y"],
    [7, 0, labelled + "5-x"],
    [4, 2, generated + 3],
    [3, 0, ""],
    [9, 0, null],
  ]) {
    const changed = statements.map((x) => [...x]);
    changed[index][slot] = id;
    expect(() => verify({ ...row.rioHistory, statements: changed })).toThrow();
  }
  expect(() =>
    verify({ ...row.rioHistory, statements: statements.slice(1) }),
  ).toThrow();
});

test("Rio generated E8 cannot replay a cold history as the next manager", () => {
  const run = (offset) =>
    rioRow("E8-generated-turtle", [
      [null, rdf + "type", null],
      ...members(
        generated + (offset + 1),
        generated + (offset + 2),
        generated + (offset + 3),
      ),
      ...members(
        generated + (offset + 4),
        generated + (offset + 5),
        generated + (offset + 6),
      ),
    ]);
  const cold = run(0);
  const verify = (n) =>
    verifyAllocationHistory({ ...run(n), ordinal: 1 }, cold, "turtle", true);
  verifyAllocationHistory(cold, undefined, "turtle", true);
  verify(6);
  expect(() => verify(0)).toThrow();
  expect(() => verify(7)).toThrow();
});

test("a refusal requires the matching same-manager retry and the original registration", () => {
  const documentIRI = "urn:roles:document";
  const root = { ontologyIRI: null, versionIRI: null, documentIRI };
  const retained = [
    {
      ontologyIRI: "urn:roles:root",
      versionIRI: null,
      documentIRI: "urn:roles:root",
    },
  ];
  const initial = {
    ...first,
    id: "collision",
    nodeIdAfter: start,
    requestedDocumentIRI: documentIRI,
    preload: ["urn:roles:root"],
    failure: {
      type: "org.semanticweb.owlapi.model.OWLOntologyAlreadyExistsException",
    },
    retained,
  };
  const retry = {
    ...root,
    launch: initial.launch,
    ordinal: 0,
    traced: true,
    id: "collision/retry",
    inputSha256:
      "0ab2ee9b75d6b554de4f48f92175606977722a42bf4ebbe9ffb332876795f974",
    requestedFormat: "turtle",
    requestedDocumentIRI: documentIRI,
    preload: initial.preload,
    loadAnnotationAxioms: true,
    failure: null,
    format: "org.semanticweb.owlapi.formats.TurtleDocumentFormat",
    rioFormat: null,
    rioParser: null,
    rioOrigin: null,
    rioHistory: null,
    blankIdentityIndeterminate: false,
    attemptedParsers: [turtle],
    enteredParser: true,
    parser: turtle,
    retained: [...retained, root],
    formatKey: "Turtle Syntax",
    closure: [root],
    imports: [],
    annotations: [],
    axioms: [["OWLDeclarationAxiom", ["OWLClass", ["IRI", "urn:retry:C"]], []]],
    headerState: "PARSED_ONE_HEADER",
    tripleCount: 1,
    unparsed: [],
    guessedDeclarations: [],
    profile: { inProfile: true, violations: [] },
    nodeIdBefore: start,
    nodeIdAfter: start,
    prior: retained,
  };
  const check = (r) =>
    verifyAllocationHistory(
      { ...initial, retry: r },
      undefined,
      "turtle",
      true,
    );
  check(retry);
  expect(() => check(null)).toThrow();
  for (const changes of [
    { prior: [] },
    { retained: [root] },
    { documentIRI: "urn:other" },
    { axioms: [] },
    { nodeIdBefore: start + 1 },
    { nodeIdAfter: start + 1 },
    { tripleCount: 0 },
    { attemptedParsers: [xml, turtle] },
    { formatKey: "Turtle" },
    { loadAnnotationAxioms: false },
    { inputSha256: "wrong" },
    { failure: {} },
  ]) {
    expect(() => check({ ...retry, ...changes })).toThrow();
  }
});
