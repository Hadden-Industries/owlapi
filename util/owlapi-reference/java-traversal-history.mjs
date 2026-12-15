import assert from "node:assert/strict";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";

const initialCounter = 2147483647;
const xml = "org.semanticweb.owlapi.rdf.rdfxml.parser.RDFXMLParser";
const turtle = "org.semanticweb.owlapi.rdf.turtle.parser.TurtleOntologyParser";
const automaticTurtle = [
  xml,
  "org.semanticweb.owlapi.owlxml.parser.OWLXMLParser",
  "org.semanticweb.owlapi.functional.parser.OWLFunctionalSyntaxOWLParser",
  "org.semanticweb.owlapi.rio.RioParserImpl",
];
const fixtures = new Map(
  traversalCases.map((fixture) => [fixture.id, fixture]),
);

// Only the frozen corpus is covered. Its Turtle '[' characters each begin
// an anonymous property list. Only native readers allocate NodeIDs for the
// generated owners and list cells here. Rio supplies its own blank labels.
function allocations(fixture, format) {
  if (fixture.format === "rdfxml") {
    assert.equal(fixture.id, "E8-generated-rdfxml");
    return 2 + 4; // Two anonymous disjointness owners and four cells.
  }
  if (format === "auto") return 0;
  return fixture.text.split("[").length - 1 + (fixture.listMarkers ?? 0);
}

/**
 * Check every raw observation in launch order before projecting its result.
 * The caller independently binds request bytes, launch name and array index.
 */
export function verifyAllocationHistory(row, previousRow, syntax, traced) {
  const fixture = fixtures.get(row.id);
  assert.ok(fixture, "Unknown traversal fixture");
  assert.equal(syntax, fixture.format);
  assert.ok(row.requestedFormat === syntax || row.requestedFormat === "auto");
  const attempts =
    syntax === "rdfxml"
      ? [xml]
      : row.requestedFormat === "auto"
        ? automaticTurtle
        : [turtle];
  assert.equal(row.traced, traced);
  assert.deepEqual(row.attemptedParsers, traced ? attempts : []);

  assert.ok(
    Number.isSafeInteger(row.nodeIdBefore) &&
      row.nodeIdBefore >= initialCounter,
  );
  assert.ok(Number.isSafeInteger(row.nodeIdAfter));
  if (previousRow === undefined || previousRow === null) {
    assert.equal(row.ordinal, 0);
    assert.equal(row.nodeIdBefore, initialCounter);
  } else {
    assert.equal(row.launch, previousRow.launch);
    assert.equal(row.traced, previousRow.traced);
    assert.equal(row.ordinal, previousRow.ordinal + 1);
    assert.equal(row.nodeIdBefore, previousRow.nodeIdAfter);
  }
  const count = allocations(fixture, row.requestedFormat);
  assert.equal(row.nodeIdAfter - row.nodeIdBefore, count);
  // Variable batches repeat one input per JVM. Bind the offset independently
  // of the previous row and never prescribe the resulting property categories.
  if (fixture.variable) {
    assert.equal(row.nodeIdBefore, initialCounter + row.ordinal * count);
  }
}
