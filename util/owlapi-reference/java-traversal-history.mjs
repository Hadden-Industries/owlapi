import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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

const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const owl = "http://www.w3.org/2002/07/owl#";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";

// RDF4J 5.0.2 uses separate per-JVM prefixes for authored labels and
// generated nodes. Derive each from the observed provider events, never
// from the chosen OWL axioms or the manager's later anonymous individuals.
function prefixes(statements) {
  const ids = statements
    .flatMap(([s, , o]) => [s, o])
    .filter((id) => id !== null);
  return {
    authored: ids.find((id) => id.startsWith("genid-"))?.slice(6, 38),
    generated: ids.find((id) => !id.startsWith("genid-"))?.slice(0, 32),
  };
}

// These finite controls have no hidden nodes. Their first-use order at
// the provider coincides with creation order. Check every later reference
// as well, including E7's shared head and the two independent E8 lists.
function verifyRio(row, previousRow, fixture) {
  const { preserveBNodeIDs, statements } = row.rioHistory;
  assert.equal(preserveBNodeIDs, false);
  assert.ok(Array.isArray(statements));
  if (!fixture.variable) return;
  const ids = prefixes(statements);
  if (previousRow)
    assert.deepEqual(ids, prefixes(previousRow.rioHistory.statements));
  assert.match(ids.generated, /^[0-9a-f]{32}$/u);
  const generated = row.id === "E8-generated-turtle";
  if (!generated) assert.match(ids.authored, /^[0-9a-f]{32}$/u);
  // The parser acquires a prefix at construction, start and cleanup.
  // SimpleValueFactory independently numbers each unnamed cell or owner.
  const label = (name) =>
    "genid-" + ids.authored + (2 + 3 * row.ordinal) + "-" + name;
  let next = allocations(fixture, "turtle") * row.ordinal;
  const allocate = () => ids.generated + ++next;
  const cell = (node, rest) => [
    [node, rdf + "first", null],
    [node, rdf + "rest", rest],
  ];
  if (row.id === "E7-xy" || row.id === "E7-yx") {
    const head = label("list");
    const tail = allocate();
    const reifier = (node, target) => [
      [node, rdf + "type", null],
      [node, owl + "annotatedSource", null],
      [node, owl + "annotatedProperty", null],
      [node, owl + "annotatedTarget", target],
      [node, rdfs + "label", null],
    ];
    const [domain, chain] = row.id.slice(-2);
    assert.deepEqual(statements, [
      [null, rdfs + "range", null],
      ...cell(head, tail),
      ...cell(tail, null),
      [null, owl + "propertyChainAxiom", head],
      [null, rdfs + "domain", null],
      ...reifier(label(domain), null),
      ...reifier(label(chain), head),
    ]);
  } else {
    assert.ok(generated || row.id === "E8");
    const members = (name) => {
      const owner = generated ? allocate() : label(name);
      const head = allocate(),
        tail = allocate();
      return [
        [owner, rdf + "type", null],
        [owner, owl + "members", head],
        ...cell(head, tail),
        ...cell(tail, null),
      ];
    };
    assert.deepEqual(statements, [
      [null, rdf + "type", null],
      ...members("y"),
      ...members("x"),
    ]);
  }
  assert.equal(
    row.tripleCount,
    statements.length + (fixture.rioListMarkers ?? fixture.listMarkers),
  );
}

// A retry has no blank nodes or imports. Its complete, separately observed
// result must account for the original registrations and no new allocation.
function verifyRetry(row) {
  if (row.failure === null) {
    assert.equal(row.retry, null);
    return;
  }
  const prior = row.preload.map((iri) => ({
    ontologyIRI: iri,
    versionIRI: null,
    documentIRI: iri,
  }));
  const root = {
    ontologyIRI: null,
    versionIRI: null,
    documentIRI: row.requestedDocumentIRI,
  };
  assert.deepEqual(row.retained, prior);
  assert.deepEqual(row.retry, {
    launch: row.launch,
    ordinal: row.ordinal,
    traced: row.traced,
    id: row.id + "/retry",
    inputSha256: createHash("sha256")
      .update("<urn:retry:C> a <http://www.w3.org/2002/07/owl#Class> .")
      .digest("hex"),
    requestedDocumentIRI: row.requestedDocumentIRI,
    requestedFormat: "turtle",
    preload: row.preload,
    loadAnnotationAxioms: true,
    failure: null,
    format: "org.semanticweb.owlapi.formats.TurtleDocumentFormat",
    rioFormat: null,
    rioOrigin: null,
    rioParser: null,
    rioHistory: null,
    blankIdentityIndeterminate: false,
    attemptedParsers: row.traced ? [turtle] : [],
    enteredParser: row.traced ? true : null,
    parser: row.traced ? turtle : null,
    prior,
    retained: [...prior, root],
    formatKey: "Turtle Syntax",
    ...root,
    closure: [root],
    imports: [],
    annotations: [],
    axioms: [["OWLDeclarationAxiom", ["OWLClass", ["IRI", "urn:retry:C"]], []]],
    headerState: "PARSED_ONE_HEADER",
    tripleCount: 1,
    unparsed: [],
    guessedDeclarations: [],
    profile: { inProfile: true, violations: [] },
    nodeIdBefore: row.nodeIdAfter,
    nodeIdAfter: row.nodeIdAfter,
  });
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
  if (traced && attempts === automaticTurtle)
    verifyRio(row, previousRow, fixture);
  else assert.equal(row.rioHistory, null);
  verifyRetry(row);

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
