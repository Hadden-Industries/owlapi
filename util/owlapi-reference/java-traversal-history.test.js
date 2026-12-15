import { expect, test } from "@jest/globals";
import { createAllocationVerifier } from "./java-traversal-history.mjs";
import {
  verifyRequest,
  verifyResultBinding,
} from "./java-traversal-observation.mjs";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";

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
const request = ({ id, requestedFormat }) => ({ id, format: requestedFormat });

function verifyRows(...rows) {
  const verify = createAllocationVerifier(rows.map(request), rows[0].traced);
  rows.forEach((row, i) =>
    verify(i, row, () => {
      expect(row.launch).toBe(rows[0].launch);
    }),
  );
}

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
    previous ? verifyRows(previous, row) : verifyRows(row);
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
    const verify = (changes) => verifyRows({ ...row, ...changes });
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
    verifyRows(raw);
    expect(() => verifyRows({ ...raw, attemptedParsers })).toThrow();
    expect(() => verifyRows({ ...raw, nodeIdBefore: start + 1 })).toThrow();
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
    verifyRows({
      ...row,
      tripleCount,
      rioHistory: { ...row.rioHistory, statements },
    });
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
  const verify = (row) => verifyRows(firstHit, secondHit, native, row);
  const next = (n, prefix) => ({
    ...repeatedType(n, prefix),
    ordinal: 3,
    nodeIdBefore: start + 2,
    nodeIdAfter: start + 2,
  });
  verify(next(4));
  expect(() => verify(next(2))).toThrow();
  expect(() => verify(next(4, "a".repeat(32)))).toThrow();
  expect(() => verifyRows(firstHit, secondHit, next(4))).toThrow();
});

test("a result-only error cannot discard verified offsets or advance the next JVM", () => {
  const firstHit = repeatedType();
  const secondHit = { ...repeatedType(2), ordinal: 1 };
  const planned = [firstHit, secondHit].map(request);
  for (const change of [
    { tripleCount: 19 },
    { tripleCount: undefined },
    { retry: {} },
  ]) {
    const verify = createAllocationVerifier(planned, true);
    expect(() => verify(0, { ...firstHit, ...change }, () => {})).toThrow();
    verify(1, secondHit, () => {});
  }
  verifyRows(firstHit);
});

test("a public input substitution invalidates later Rio allocations, despite unchanged NodeIDs", () => {
  const automaticRead = {
    ...repeatedType(),
    traced: false,
    attemptedParsers: [],
    rioHistory: null,
  };
  const duplicates = { ...automaticRead, id: "declaredDuplicates" };
  const noBlanks = { ...automaticRead, id: "group-0" };
  const native = {
    ...automaticRead,
    requestedFormat: "turtle",
    nodeIdAfter: start + 2,
  };
  const verify = createAllocationVerifier(
    [duplicates, duplicates, noBlanks, native].map(request),
    false,
  );
  expect(() =>
    verify(0, noBlanks, () => {
      throw new Error("Unbound input");
    }),
  ).toThrow("Unbound input");
  expect(() => verify(1, { ...duplicates, ordinal: 1 }, () => {})).toThrow(
    "Unverified earlier Rio",
  );
  verify(2, { ...noBlanks, ordinal: 2 }, () => {});
  verify(3, { ...native, ordinal: 3 }, () => {});
});

test.each(["turtle", "auto"])(
  "a changed annotation setting on %s rejects the read without losing later Rio evidence",
  (format) => {
    const planned = {
      id: "group-0",
      text: traversalCases.find((fixture) => fixture.id === "group-0").text,
      documentIRI: "urn:roles:document",
      format,
      preload: [],
      loadAnnotationAxioms: true,
    };
    const row = {
      ...first,
      id: planned.id,
      traced: false,
      requestedFormat: format,
      requestedDocumentIRI: planned.documentIRI,
      inputSha256:
        "4f4b7be0dd63e1ad780707a3fc2289b611fb57ab612d933a9bfb3134eca77ebe",
      loadAnnotationAxioms: false,
      preload: [],
      attemptedParsers: [],
      enteredParser: null,
      parser: null,
      format:
        "org.semanticweb.owlapi.formats." +
        (format === "auto"
          ? "RioTurtleDocumentFormat"
          : "TurtleDocumentFormat"),
      nodeIdAfter: start,
    };
    const next = {
      ...planned,
      id: "declaredDuplicates",
      text: traversalCases.find(
        (fixture) => fixture.id === "declaredDuplicates",
      ).text,
      format: "auto",
    };
    const later = {
      ...row,
      id: next.id,
      requestedFormat: "auto",
      format: "org.semanticweb.owlapi.formats.RioTurtleDocumentFormat",
      inputSha256:
        "ba50587850824d24b9cb2a85a1d17ea675f9795d65e3dc6fef201bb00acf6713",
      loadAnnotationAxioms: true,
      ordinal: 1,
    };
    const verify = createAllocationVerifier([planned, next], false);
    verify(0, row, () => verifyRequest(planned, row, "turtle", false, false));
    expect(() => verifyResultBinding(planned, row, "turtle")).toThrow();
    verify(1, later, () => verifyRequest(next, later, "turtle", false, false));
    verifyResultBinding(next, later, "turtle");
  },
);

test("unproven provider callbacks do not taint independently verified native counters", () => {
  const auto = repeatedType();
  const native = {
    ...auto,
    ordinal: 1,
    requestedFormat: "turtle",
    attemptedParsers: [turtle],
    rioHistory: null,
    nodeIdAfter: start + 2,
  };
  const later = {
    ...repeatedType(2),
    ordinal: 2,
    nodeIdBefore: start + 2,
    nodeIdAfter: start + 2,
  };
  const verify = createAllocationVerifier(
    [auto, native, later].map(request),
    true,
  );
  expect(() => verify(0, { ...auto, rioHistory: null }, () => {})).toThrow();
  verify(1, native, () => {});
  expect(() => verify(2, later, () => {})).toThrow("Unverified earlier Rio");
});

test("a native row is checked against the plan even after a missing earlier attempt", () => {
  const plan = [first, first].map(request);
  for (const delta of [0, 6]) {
    const verify = createAllocationVerifier(plan, true);
    expect(() =>
      verify(0, null, () => {
        throw new Error("missing slot");
      }),
    ).toThrow("missing slot");
    const next = () =>
      verify(
        1,
        {
          ...first,
          ordinal: 1,
          nodeIdBefore: start + delta,
          nodeIdAfter: start + delta + 6,
        },
        () => {},
      );
    if (delta === 0) expect(next).toThrow();
    else next();
  }
});

test("Rio records both prefixes, actual references and generated cell order independently of NodeID", () => {
  const statements = [
    [null, rdf + "type", null],
    ...members(labelled + "2-y", generated + 1, generated + 2),
    ...members(labelled + "2-x", generated + 3, generated + 4),
  ];
  const row = rioRow("E8", statements);
  const verify = (history) => verifyRows({ ...row, rioHistory: history });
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
  const verify = (n) => verifyRows(cold, { ...run(n), ordinal: 1 });
  verifyRows(cold);
  verify(6);
  expect(() => verify(0)).toThrow();
  expect(() => verify(7)).toThrow();
});

function collisionRecord() {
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
    profileFindings: [],
    nodeIdBefore: start,
    nodeIdAfter: start,
    prior: retained,
  };
  return { initial, retry };
}

test("a refusal requires the matching same-manager retry and the original registration", () => {
  const { initial, retry } = collisionRecord();
  const [root] = retry.closure;
  const check = (r) => verifyRows({ ...initial, retry: r });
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
    { profileFindings: undefined },
    { inputSha256: "wrong" },
    { failure: {} },
  ]) {
    expect(() => check({ ...retry, ...changes })).toThrow();
  }
});

test.each([true, false])(
  "retry input and route substitutions invalidate only dependent Rio reads, traced=%s",
  (traced) => {
    const { initial, retry } = collisionRecord();
    const route = traced
      ? {}
      : {
          traced: false,
          attemptedParsers: [],
          enteredParser: null,
          parser: null,
          rioHistory: null,
        };
    const collision = { ...initial, ...route };
    const expectedRetry = { ...retry, ...route };
    const later = { ...repeatedType(), ordinal: 1, ...route };
    const native = {
      ...initial,
      ...route,
      ordinal: 2,
      id: "J10-q",
      failure: null,
      nodeIdAfter: start + 2,
    };
    const plan = [collision, later, native].map(request);
    function check(observed, affectsRio) {
      const verify = createAllocationVerifier(plan, traced);
      expect(() =>
        verify(0, { ...collision, retry: observed }, () => {}),
      ).toThrow();
      const next = () => verify(1, later, () => {});
      if (affectsRio) expect(next).toThrow("Unverified earlier Rio");
      else next();
      verify(2, native, () => {});
    }
    // Same native counters as the requested retry, but a different allocator.
    check({ ...later, id: "declaredDuplicates", ordinal: 0 }, true);
    for (const change of [
      { inputSha256: "substituted" },
      { requestedFormat: "auto" },
      { parser: automatic.at(-1) },
      { attemptedParsers: automatic },
      { rioHistory: { preserveBNodeIDs: false, statements: [] } },
    ])
      check({ ...expectedRetry, ...change }, true);
    for (const change of [
      { loadAnnotationAxioms: false },
      { tripleCount: 2 },
      { axioms: [] },
      { retained: [] },
      { nodeIdAfter: start + 1 },
    ])
      check({ ...expectedRetry, ...change }, false);
    check(null, false);
    check(undefined, false);
  },
);
