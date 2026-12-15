import { expect, test } from "@jest/globals";
import { verifyAllocationHistory } from "./java-traversal-history.mjs";

const start = 2147483647;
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
  ["E8-generated-turtle", "auto", "turtle", automatic, 0],
  ["E8-generated-rdfxml", "auto", "rdfxml", [xml], 6],
  ["E8-generated-rdfxml", "rdfxml", "rdfxml", [xml], 6],
  ["E8", "turtle", "turtle", [turtle], 4],
  ["E7-xy", "turtle", "turtle", [turtle], 1],
  ["J10-f2", "turtle", "turtle", [turtle], 2],
  ["E4-typed", "turtle", "turtle", [turtle], 1],
  ["E10-typed", "turtle", "turtle", [turtle], 1],
  ["E11-typed", "turtle", "turtle", [turtle], 1],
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
    const raw = { ...row, traced: false, attemptedParsers: [] };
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
