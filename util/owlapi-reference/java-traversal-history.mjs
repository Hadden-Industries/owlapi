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

// SHA-256 (base64url) of the ordered RDF4J callback tuples for each fixed
// input, checked independently against the frozen and signed ac16a22f raw
// traces in both annotation modes. The driver reports blank references and
// predicates, not named subjects/objects. Equal projections share a digest.
const fixedRioDigests = new Map([
  ["group-0", "IHZk05UfPai5_1naqUp6Nw_axASbvS1OGctD8kWpdBU"],
  ["group-2", "c-Bv8GivI6Nq8onHGxLT-rErvoMxYLWXbpVf2RFKNJQ"],
  ["groupZ-0", "eOPCauJ55Y_mgWN13RyKzLFV0H6SnouabEDqvJa-L_8"],
  ["groupZ-2", "C9ITYtUh_dtn0XYGcQLs3rwGusWs8QL9moGK13kQHio"],
  ["collision", "D_p-z2dLmu3E8UdQWT-5f6YyiiIjDFq7LhnlTG4PxmM"],
  ["E4-group", "ebi4G2uX0rchwJ0yr5wqt-U4OvomiZVMZsJu0ZOi9Ag"],
  ["declaredDuplicates", "AJmw5M3NVZpeBY6MTVL8Pc2yxqIr0snL7BET0Syl7vc"],
  ["E1", "pjj7Ln-sGT-TxIcRLXIberPnPhIaQJlmHVFLHRCwRtw"],
  ["E1-object", "AGu8ioeOJZrPwv1Hw81Z0-2RkoI-h_2wL1XEqktEhE8"],
  ["E2-J1", "cq5qgTCn6TdrjMiGdBFOKw01KhzKLcA9_eF34zmzjqs"],
  ["E2-J1-nested", "EjJh1rSTWIBQh8egAkBjLbMBwDNQF_9_8PNJERuAE3U"],
  ["E2-data", "SynpbQal-oidAZkNOIkjD-pKqkDd0537kGJLsqR1CCc"],
  ["R1", "cq5qgTCn6TdrjMiGdBFOKw01KhzKLcA9_eF34zmzjqs"],
  ["R1-named", "ZEC7T9qPRp1JCvXTypuJB4KH0YcuqS8BA1jV6MgOiEQ"],
  ["C1", "tgBJoUIWZZd5kFNBNX7RY6OtGGMUsrlRg2NlcadVYsA"],
  ["C1-named", "cvllM8SOolatXNnUQoWYt6X8kDV_Q8QIj716EjrKFYE"],
  ["E3", "Y77I0TMa59Ynb7oCbF8E5j-jIpfSigxbzin4FS9MHHE"],
  ["E10-typed", "JPB3XK3ya54vXtQKuS4lCHJL070Osg9acJ_WRDfayvM"],
  ["E11-typed", "pWyfYPXKAsiBp3wcsbV5HQd90nF0qto5DL5tbkQYeuo"],
  ["E4-typed", "CFKiuTzlU3f_ii12_QGyp7jQjoud0Srx8ocHd_yBxnk"],
  ["E10", "BTyC_OjgV27VBTCNWG97Kce73dtlpLVqV_w6yl8rL9M"],
  ["E11", "OMzYhw4iOwt_BzvWw4TlAhHgs3-ORQskri4RZD5IHnc"],
  ["E4", "7L8E-llVIcWeHDmY7nrH5k24VzL5VlxdcE2NkBqLFsM"],
  ["J2-functional-first", "8Ck-JBoilJ87JztrukQIkZ0mTikOeYycw8zLKoHIrZE"],
  ["J2", "B41eeHbY174qyX8n5ijv7HQPPzeC8m7a7gcdEBPVJQM"],
  ["R3", "4bs-JzobzU1sMUwKOMtDx_i5Mc7e0C7sP0SV3EJ3Z8Y"],
  ["C2", "CFKiuTzlU3f_ii12_QGyp7jQjoud0Srx8ocHd_yBxnk"],
  ["E5-typed", "GJyUgx3pS6y6iZol5xnp48A9ZCmKXQGQ7FkRtsQTUeI"],
  ["J4-typed", "zLzLLP0P_EWDAcPBI0wejyRgCQqZqJ0lFb3koV_kv5A"],
  ["E5", "dbnjon3bCI4obALNtGGqYx50PCzV3Y3CKPsIGlsCdrg"],
  ["J4", "FKdMw8DywxTA0hHAALl1X-34kjGAM7iDLVC_XXpHIyo"],
  ["E6-no-label", "sy6_fNgdIqLr5h4QVsgk0oVNQ0gdSd4yqxsnd-OwSkE"],
  ["E6-label", "xvMprW2KDqdffisqRLkbzzwIlG7DOnBnP6bJ1Hf4Tcs"],
  ["E6-prior-no-label", "BJhBnhAFHLmlJ8tW1E_bsyyL90EupFeMqR0jHQ91tH8"],
  ["E6-prior-label", "4I9aFOfxWErlCReBaWECIW5HZhJu7FVs5gdjh30hJ6c"],
  ["E6-no-label-reversed", "UmTpqV8aidYsJVA_LOCp4dXh6MK-0RmjNKJ2zKcEOMU"],
  ["E6-label-reversed", "L5Nfj4sr-Xi69Toj2m7wh_wfu5PCPbuEKJky-RehMXk"],
  ["E6-prior-no-label-reversed", "rR_Gp1tT54yo9qObKrmogFL1LCOscy6q9Oob6EP7a8A"],
  ["E6-prior-label-reversed", "injDg-vZOJgidxySAXcbSf1JSQWkttBMxbgD3HeiLuY"],
  ["E6", "G4ZwkQYac3OmmsqqjDJ8FZL8UksvQ9usF3_eRBMhgp8"],
  ["C9", "iuXXfE3zeDl2t3Rq-X-pvr-L2sXdJhcyCKsAHnfGWfU"],
  ["R6", "nw_6W02hUxGBO-WMW5QUCqULYJwFSIOwcuGBGjdmvMc"],
  ["J7", "jacrbtd7NwlOLhIz94EvcEE2yHVBLWYoqyyQ6cCvqtA"],
  ["J7-label", "9QVditYeYpGmNcbLpXkh5hKFGoVswiXHbL8APmLSA48"],
  ["J8", "VEkoWVrx8ToUyTRt7rxK2ROthuy6R2QwPbqy1MkHhuk"],
  ["J9", "z-HUltisPxNMFo0rywKYJetfwLkEoaTlupmPsqQy694"],
  ["E9-sameAs", "thQ7b6E3snePgo7ZxgdYYElGa08-ipTKJrhcNwhrASs"],
  ["E9-differentFrom", "wj7H7SvSLqOm4g17-USuZ-8b9JyK5W8QV_PJVmFVThM"],
  ["J5-transitive", "dTdRKWgeJyUMpOhxYqcvc2GPB5KUM2dmZUmOylVWUTM"],
  ["J5-sameAs", "XqWUOHdK4YIEGZPeQRPmkaC9mKiVXbcNvRYzyotj7wg"],
  ["J3-onClass", "LjQVR6z_5jty-reQl3Tsx_jqr0YP9nIE1AK_V4nU6Ck"],
  ["J3-onDataRange", "Qa9WpTKn2Ysh5exyhGQavh3Mhi7lIsOqQr6pPj1ZSeA"],
  ["J3-onProperty", "X0XhVOPeWCfGODlaeQDaan-jVw-e3gvucE_XIJCoXEk"],
  ["J3-someValuesFrom", "DIixyzdbx_x7keinx7ETHaBBw_A8zx-KIEf1vQVgzy0"],
  ["J3-allValuesFrom", "hivPu7DwBaQM8C-Gvkd6bMOwDUe0-YvIBU7yiy1J3m0"],
  ["J6", "ZN-_NYkSX07-LRiZ9rYhDiI0Oyw7LVzkHCfA4O4qQ3I"],
  ["J6-reversed", "R7OM0gHcAQGaZz_t-UhK235G-w9QBY9rX6oSL0hNzlI"],
  ["J6-anonymous", "CiKEGAsLQ-g70yhOG9si_sEeJpmwgDjcA0GAxIuHzVU"],
  ["declaration-single", "jBi9niqSjoHKhZDAn0St_VNHv0gcUmpXwr_5a7Dmq8Q"],
  ["declaration-repeat", "JB7djfRN-EVYtkLy2ShfivpPE9RGR8z_pFGAtP-31xg"],
  ["J10-none", "OS2BPEkI7Hq4DMDtQ3ybeGPg-iHwbHi0mfKUPVfIg38"],
  ["J10-f2", "FTX9ORCYWW88TLWYfAvpeYL45gIlKUALfd34Ksv0krk"],
  ["J10-f10", "FTX9ORCYWW88TLWYfAvpeYL45gIlKUALfd34Ksv0krk"],
  ["J10-q", "dnLcPqylsyv0QejM7BpxRO6the3DSTDiRE7wO5vji9M"],
  ["R5-none", "OS2BPEkI7Hq4DMDtQ3ybeGPg-iHwbHi0mfKUPVfIg38"],
  ["R5-f2", "FTX9ORCYWW88TLWYfAvpeYL45gIlKUALfd34Ksv0krk"],
  ["R5-f10", "FTX9ORCYWW88TLWYfAvpeYL45gIlKUALfd34Ksv0krk"],
  ["R5-q", "dnLcPqylsyv0QejM7BpxRO6the3DSTDiRE7wO5vji9M"],
]);

function verifyFixedRio(row, offset, prefix) {
  const { statements } = row.rioHistory;
  const local = new Map();
  // Every blank in this fixed roster is generated. Validate the absolute
  // suffix before numbering locally so a cold singleton and a later replay
  // can share a digest without crediting a shifted first allocation.
  function reference(id) {
    if (id === null) return null;
    assert.equal(typeof id, "string");
    if (!local.has(id)) {
      prefix ??= id.slice(0, 32);
      assert.match(prefix, /^[0-9a-f]{32}$/u);
      const position = local.size + 1;
      assert.equal(id, prefix + (offset + position));
      local.set(id, position);
    }
    return local.get(id);
  }
  const tuples = statements.map((statement) => {
    assert.ok(Array.isArray(statement) && statement.length === 3);
    const [subject, predicate, object] = statement;
    assert.equal(typeof predicate, "string");
    return [reference(subject), predicate, reference(object)];
  });
  // json-identity-contract: ordered-tuple; owner: fixed Rio traversal; reason: Typed provider callbacks preserve positions and repeated references.
  const digest = createHash("sha256")
    .update(JSON.stringify(tuples))
    .digest("base64url");
  assert.equal(
    digest,
    fixedRioDigests.get(row.id),
    "Unexpected Rio callbacks for " + row.id,
  );
  return prefix;
}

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
function verifyVariableRio(row, previousPrefixes, offset) {
  const { statements } = row.rioHistory;
  const ids = prefixes(statements);
  if (previousPrefixes) assert.deepEqual(ids, previousPrefixes);
  assert.match(ids.generated, /^[0-9a-f]{32}$/u);
  const generated = row.id === "E8-generated-turtle";
  if (!generated) assert.match(ids.authored, /^[0-9a-f]{32}$/u);
  // The parser acquires a prefix at construction, start and cleanup.
  // SimpleValueFactory independently numbers each unnamed cell or owner.
  const label = (name) =>
    "genid-" + ids.authored + (2 + 3 * row.ordinal) + "-" + name;
  let next = offset;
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
  return ids;
}

const retryDigest = createHash("sha256")
  .update("<urn:retry:C> a <http://www.w3.org/2002/07/owl#Class> .")
  .digest("hex");

// The only planned retry is a native read of one named declaration. An
// observed replacement could spend Rio IDs without moving Java's counter.
function retryBinding(row) {
  return {
    launch: row.launch,
    ordinal: row.ordinal,
    traced: row.traced,
    id: row.id + "/retry",
    inputSha256: retryDigest,
    requestedFormat: "turtle",
    rioFormat: null,
    rioOrigin: null,
    rioParser: null,
    rioHistory: null,
    attemptedParsers: row.traced ? [turtle] : [],
    enteredParser: row.traced ? true : null,
    parser: row.traced ? turtle : null,
  };
}

function verifyRetryInput(row) {
  const { retry } = row;
  // A missing receipt fails the result check. When there is evidence of
  // an invocation, require its entire binding before crediting later reads.
  if (retry === null || retry === undefined) return;
  const binding = retryBinding(row);
  const keys = Object.keys(binding);
  if (!keys.some((key) => Object.hasOwn(retry, key))) return;
  for (const key of keys) assert.deepEqual(retry[key], binding[key], key);
}

// Keep registration, settings and outcome checks local to this result.
function verifyRetryResult(row) {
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
    ...retryBinding(row),
    requestedDocumentIRI: row.requestedDocumentIRI,
    preload: row.preload,
    loadAnnotationAxioms: true,
    failure: null,
    format: "org.semanticweb.owlapi.formats.TurtleDocumentFormat",
    blankIdentityIndeterminate: false,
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
    profileFindings: [],
    nodeIdBefore: row.nodeIdAfter,
    nodeIdAfter: row.nodeIdAfter,
  });
}

/**
 * One verifier per JVM launch. Call once per planned slot, in order, even
 * when binding fails. verifyInput authenticates only the primary bytes,
 * position and parser route. Apply that same boundary to any retry. A gap
 * in either invocation withholds later reads that depend on Rio allocations.
 * Java reports absolute NodeID boundaries independently on every row.
 * Settings, metadata and results are checked outside that boundary.
 */
export function createAllocationVerifier(requests, traced) {
  let ordinal = 0;
  let nativeNext = initialCounter;
  let rioNext = 0;
  let rioGap = false;
  let fixedPrefix;
  let variablePrefixes;
  return (index, row, verifyInput) => {
    assert.equal(index, ordinal);
    ordinal++;
    const { id, format } = requests[index];
    const fixture = fixtures.get(id);
    assert.ok(fixture, "Unknown traversal fixture");
    const attempts =
      fixture.format === "rdfxml"
        ? [xml]
        : format === "auto"
          ? automaticTurtle
          : [turtle];
    const rio = attempts === automaticTurtle;
    // Advance the plan from sealed inputs alone. A changed or missing row
    // cannot shift the next expected offset to fit its replacement.
    const nativeBefore = nativeNext;
    const rioBefore = rioNext;
    nativeNext += allocations(fixture, format);
    if (rio) rioNext += allocations(fixture, "turtle");
    try {
      verifyInput();
      assert.equal(row.id, id);
      assert.equal(row.requestedFormat, format);
      assert.equal(row.traced, traced);
      assert.equal(row.ordinal, index);
      assert.deepEqual(row.attemptedParsers, traced ? attempts : []);
      if (rio && traced) {
        assert.equal(row.rioHistory.preserveBNodeIDs, false);
        assert.ok(Array.isArray(row.rioHistory.statements));
        if (fixture.variable) {
          variablePrefixes = verifyVariableRio(
            row,
            variablePrefixes,
            rioBefore,
          );
        } else {
          fixedPrefix = verifyFixedRio(row, rioBefore, fixedPrefix);
        }
      } else {
        assert.equal(row.rioHistory, null);
      }
      verifyRetryInput(row);
    } catch (error) {
      // An unknown or substituted route could also have spent Rio IDs.
      // A verified native boundary remains usable independently below.
      rioGap = true;
      throw error;
    }

    assert.equal(row.nodeIdBefore, nativeBefore);
    assert.equal(row.nodeIdAfter, nativeNext);
    if (rioNext !== rioBefore)
      assert.ok(!rioGap, "Unverified earlier Rio allocations");

    // Metadata and the same-document retry describe this result only.
    if (rio && traced && row.failure === null) {
      assert.equal(
        row.tripleCount,
        row.rioHistory.statements.length +
          (fixture.rioListMarkers ?? fixture.listMarkers ?? 0),
      );
    }
    verifyRetryResult(row);
  };
}
