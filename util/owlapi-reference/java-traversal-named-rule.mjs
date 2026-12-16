import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
import { compareTraversalOutcomes as same } from "./java-traversal-comparison.mjs";
import { documentBlanks } from "./java-traversal-observation.mjs";

// The approved supplement covers this exact Turtle document and no other
// variable case. It does not change the general reference selector.
export const namedRuleText =
  prefixes +
  `@prefix swrl: <http://www.w3.org/2003/11/swrl#>.
@prefix daml: <http://www.daml.org/2001/03/daml+oil#>.
:v a swrl:Variable . _:inner a owl:Class; owl:complementOf :C .
:q a swrl:Imp; swrl:body ([ a swrl:ClassAtom; swrl:classPredicate [ a owl:Class; owl:complementOf _:inner ]; swrl:argument1 :v ]) .
:z a swrl:Imp; swrl:body ([ a swrl:ClassAtom; swrl:classPredicate _:inner; swrl:argument1 :v ]) .
`;
export const namedRuleDigest =
  "c629b03183ec0053e661f6eabc8e8a0544f7af5a1274184077cce330271b1eb0";
const sha = (value) => createHash("sha256").update(value).digest("hex");
const documentIRI = "urn:roles:document";
const blank = (id) => ["blank", documentIRI, id];
const iri = (name) => ["IRI", "urn:roles:" + name];
const annotation = (name, subject, value) => [
  "OWLAnnotationAssertionAxiom",
  ["OWLAnnotationProperty", ["IRI", "http://www.w3.org/2003/11/swrl#" + name]],
  subject,
  value,
  [],
];

// One bijection across both sets is essential. The two classPredicate
// objects must be the same nodes that occur in the complement chain.
export function namedRuleModel(enabled) {
  const inner = blank("inner"),
    outer = blank("outer");
  const predicate = {
    termType: "NamedNode",
    value: "http://www.w3.org/2002/07/owl#complementOf",
  };
  const axioms = [["SWRLRule", [], [], []]];
  if (enabled)
    axioms.push(
      annotation("body", iri("q"), blank("qList")),
      annotation("body", iri("z"), blank("zList")),
      annotation("argument1", blank("qAtom"), iri("v")),
      annotation("argument1", blank("zAtom"), iri("v")),
      annotation("classPredicate", blank("qAtom"), outer),
      annotation("classPredicate", blank("zAtom"), inner),
    );
  return {
    documentIRI,
    ontologyIRI: null,
    versionIRI: null,
    imports: [],
    annotations: [],
    axioms,
    headerState: "PARSED_ONE_HEADER",
    tripleCount: 19,
    guessedDeclarations: [],
    unparsed: [
      { subject: outer, predicate, object: inner },
      {
        subject: inner,
        predicate,
        object: { termType: "NamedNode", value: "urn:roles:C" },
      },
    ],
  };
}

function resultFields(row) {
  const full = { ...row };
  for (const field of [
    "launch",
    "traced",
    "ordinal",
    "nodeIdBefore",
    "nodeIdAfter",
    "rioFormat",
    "rioParser",
    "rioOrigin",
    "rioHistory",
    "parser",
    "attemptedParsers",
    "enteredParser",
  ])
    delete full[field];
  return full;
}

// Tag findings in the same unordered collection so their expressions and
// owning axioms share the model's blank labels, including repeated findings.
function withFindings({ profileFindings, ...outcome }) {
  outcome.axioms = [
    ...outcome.axioms,
    ...profileFindings.map((item) => ["finding", item]),
  ];
  return outcome;
}

// An unobserved public return does not expose a Java blank-node crosswalk.
// Compare the two namespaces separately before using a measured association.
function publicView(row) {
  const outcome = documentBlanks(resultFields(row));
  for (const triple of outcome.unparsed)
    for (const term of Object.values(triple)) {
      if (term[0] === "blank") term[1] += "#residual";
    }
  return withFindings(outcome);
}

export function mappedNamedRuleView(model) {
  // The actual native and Rio formats differ. After applying the measured
  // association, keep residual labels in the original document scope.
  const fields = resultFields(model);
  delete fields.requestedFormat;
  delete fields.format;
  delete fields.formatKey;
  return withFindings(fields);
}

// Serial development replay. Pin the four ordinary and four traced request
// and response pairs plus all four annotation-on endModel observations.
// Raw captures stay outside the package. A missing capture cannot qualify.
export function verifyNamedRuleProof(text, captures) {
  assert.equal(sha(text), namedRuleDigest);
  assert.equal(captures.length, 8);
  const digests = captures.map(
    ({ tag, request, control, response, details }) => [
      tag,
      sha(request),
      sha(control),
      response && sha(response),
      details && sha(details),
    ],
  );
  // Each ordered row binds the request, unmodified result and observer hashes.
  const proofDigest = sha(JSON.stringify(digests));
  assert.equal(
    proofDigest,
    "cc1ba768a926c24046212b6be1bceb3b139e809d0133376011f71776cd6c6b7d",
  );
  const unmodified = new Map();
  const mapped = new Map();
  for (const { tag, request, control, response, details } of captures) {
    const [mode, format, lane] = tag.split("-");
    const enabled = mode === "default";
    const [original] = JSON.parse(control).rows;
    assert.equal(JSON.parse(request)[0].text, text);
    assert.equal(original.inputSha256, namedRuleDigest);
    assert.equal(original.blankIdentityIndeterminate, enabled);
    const route = mode + "-" + format;
    if (lane === "public") unmodified.set(route, publicView(original));
    assert.ok(same(unmodified.get(route), publicView(original)));
    const observed = enabled ? JSON.parse(response).rows[0] : original;
    assert.ok(same(unmodified.get(route), publicView(observed)));
    const model = documentBlanks(observed);
    if (enabled) {
      const { status, hits } = JSON.parse(details);
      assert.equal(status, 0);
      assert.equal(hits.length, 1);
      const { pairs, providerClass, receiverClass, method } = hits[0];
      assert.equal(
        method,
        "org.semanticweb.owlapi.rdf.rdfxml.parser.OWLRDFConsumer.endModel()",
      );
      assert.equal(
        providerClass,
        "org.semanticweb.owlapi.util.RemappingIndividualProvider",
      );
      assert.equal(
        receiverClass,
        format === "auto"
          ? "org.semanticweb.owlapi.rio.RioOWLRDFConsumerAdapter"
          : "org.semanticweb.owlapi.rdf.turtle.parser.OWLRDFConsumerAdapter",
      );
      const refs = new Set(
        model.axioms.flatMap((a) =>
          a.filter((t) => t[0] === "blank").map((t) => "_:" + t[2]),
        ),
      );
      assert.equal(refs.size, 6);
      assert.equal(Object.keys(pairs).length, 6);
      assert.deepEqual(new Set(Object.values(pairs)), refs);
      for (const triple of model.unparsed)
        for (const term of Object.values(triple)) {
          if (term[0] !== "blank") continue;
          const key = "_:" + term[2];
          assert.ok(Object.hasOwn(pairs, key));
          term[2] = pairs[key].slice(2);
        }
    }
    const expected = namedRuleModel(enabled);
    // Both released Turtle providers synthesize a list marker per cell.
    const selected = Object.fromEntries(
      Object.keys(expected).map((k) => [k, model[k]]),
    );
    assert.ok(same({ ...expected, tripleCount: 21 }, selected), tag);
    const joint = mappedNamedRuleView(model);
    if (mapped.has(mode)) assert.ok(same(mapped.get(mode), joint), tag);
    else mapped.set(mode, joint);
  }
  return digests;
}
