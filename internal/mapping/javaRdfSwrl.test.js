import { expect, jest, test } from "@jest/globals";
import { scopedSwrlCases } from "../../util/owlapi-reference/scoped-swrl-fixtures.mjs";

const fixtures = new Map(
  (await scopedSwrlCases()).map(({ id, text }) => [id, text]),
);
const seam = "../behavior/javaRdfTraversal.js";
let api;
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
try {
  await jest.isolateModulesAsync(async () => {
    api = await import("../../index.js");
  });
} finally {
  jest.unstable_unmockModule(seam);
}

async function load(text, options = {}, format = "rdfxml") {
  const manager = api.OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const { ontology, documents } =
    await manager.loadOntologyGraphFromOntologyDocument(
      new api.StringDocumentSource(text, {
        format,
        documentIRI: "urn:fixture:rules",
      }),
      { parsingMode: "compatible", ...options },
    );
  const metadata = manager
    .getOntologyFormat(ontology)
    .getOntologyLoaderMetaData();
  expect(metadata.getUnparsedTriples()).toEqual([]);
  expect(documents[0].context.diagnostics.map(({ code }) => code)).toEqual([
    "RDF_DATASET_GRAPHS_MERGED",
  ]);
  return ontology;
}

function ruleOf(ontology) {
  const rules = [...ontology.getAxiomsByType("SWRLRule")];
  expect(rules).toHaveLength(1);
  expect(ontology.getAxiomsByType("OWLClassAssertionAxiom").size).toBe(0);
  return rules[0];
}

test("the selected RDF reader admits the scoped rule once at both limits", async () => {
  const ontology = await load(fixtures.get("simple"), {
    maxAxioms: 4,
    maxRdfListLength: 2,
  });
  const rule = ruleOf(ontology);
  expect(ontology.getAxiomCount()).toBe(4);
  expect(rule.body.map((atom) => atom.kind)).toEqual([
    "SWRLClassAtom",
    "SWRLObjectPropertyAtom",
  ]);
  expect(rule.body.map((atom) => atom.predicate.iri.value)).toEqual([
    "urn:owlapi:test:swrl#C",
    "urn:owlapi:test:swrl#p",
  ]);
  expect(rule.head).toHaveLength(1);
  expect(rule.head[0].predicate.iri.value).toBe("urn:owlapi:test:swrl#q");
  expect(rule.head[0].firstArgument.iri.value).toBe("urn:swrl:var#x");
  expect(rule.head[0].secondArgument.iri.value).toBe("urn:swrl#x");
  expect([...ontology.getIndividualsInSignature()]).toEqual([]);
});

test.each([
  ["maxAxioms", 3],
  ["maxRdfListLength", 1],
])(
  "the selected reader charges %s for rule construction",
  async (resource, limit) => {
    await expect(
      load(fixtures.get("simple"), { [resource]: limit }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource,
      limit,
      ...(resource === "maxRdfListLength" && { observed: 2 }),
    });
  },
);

test.each(["unsupported-first", "unsupported-last"])(
  "%s rejects the entire document even without warnings",
  async (id) => {
    await expect(
      load(fixtures.get(id), { collectWarnings: false }),
    ).rejects.toMatchObject({
      code: "UNSUPPORTED_CONSTRUCT",
      construct: "http://www.w3.org/2003/11/swrl#BuiltinAtom",
    });
  },
);

test("the unsupported rule refuses before a pending range can exhaust the axiom budget", async () => {
  const text = `@prefix swrl: <http://www.w3.org/2003/11/swrl#>.
    @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.
    <urn:q> rdfs:range <urn:C>.`;
  const options = { maxAxioms: 0 };
  await expect(load(text, options, "turtle")).rejects.toMatchObject({
    code: "RESOURCE_LIMIT_EXCEEDED",
    resource: "maxAxioms",
  });
  const rule = "[] a swrl:Imp; swrl:body ([a swrl:BuiltinAtom]).";
  await expect(
    load(text + "\n" + rule, options, "turtle"),
  ).rejects.toMatchObject({
    code: "UNSUPPORTED_CONSTRUCT",
    construct: "http://www.w3.org/2003/11/swrl#BuiltinAtom",
  });
});

test("a complete shared list is readable, a crossed tail is rejected", async () => {
  const rule = ruleOf(await load(fixtures.get("shared-list")));
  expect(rule.body).toHaveLength(1);
  expect(rule.head).toEqual(rule.body);
  await expect(load(fixtures.get("crossed-list"))).rejects.toMatchObject({
    code: "OWL_SYNTAX_ERROR",
    message: "Shared or crossed RDF list tails are not allowed",
  });
});

test("rule annotations survive disabled annotation axioms and nested annotations refuse", async () => {
  const options = { loadAnnotationAxioms: false };
  const text = fixtures.get("annotated");
  const rule = ruleOf(await load(text, options));
  expect(rule.annotations).toHaveLength(3);
  expect(
    rule.annotations.map((a) => [a.value.lexicalForm, a.value.language]),
  ).toContainEqual(["Incompatible links", "en"]);
  const nested = text
    .replace("<swrl:Imp>", '<swrl:Imp rdf:nodeID="rule">')
    .replace(
      "</rdf:RDF>",
      '<owl:Annotation><owl:annotatedSource rdf:nodeID="rule"/><owl:annotatedProperty rdf:resource="http://www.w3.org/2000/01/rdf-schema#comment"/><owl:annotatedTarget>Both endpoints are excluded.</owl:annotatedTarget><rdfs:label>nested</rdfs:label></owl:Annotation></rdf:RDF>',
    );
  await expect(load(nested, options)).rejects.toMatchObject({
    code: "UNSUPPORTED_CONSTRUCT",
    construct: "http://www.w3.org/2000/01/rdf-schema#comment",
  });
});

test("a declared data assertion on the rule and a label on a variable stay separate", async () => {
  const text = fixtures
    .get("annotated")
    .replace("owl:AnnotationProperty", "owl:DatatypeProperty")
    .replace(
      "</rdf:RDF>",
      '<rdf:Description rdf:about="urn:swrl#x"><rdfs:label>ordinary</rdfs:label></rdf:Description></rdf:RDF>',
    );
  const ontology = await load(text);
  expect(ruleOf(ontology).annotations).toHaveLength(2);
  expect(
    [...ontology.getAxiomsByType("OWLDataPropertyAssertionAxiom")].map(
      (a) => a.property.iri.value,
    ),
  ).toEqual(["urn:owlapi:test:swrl#enabled"]);
  expect(
    [...ontology.getAxiomsByType("OWLAnnotationAssertionAxiom")].map(
      (a) => a.value.lexicalForm,
    ),
  ).toEqual(["ordinary"]);
});

test("comparison atoms and anonymous predicates consume only their syntax", async () => {
  const text = `@prefix swrl: <http://www.w3.org/2003/11/swrl#>.
    @prefix owl: <http://www.w3.org/2002/07/owl#>.
    <urn:C> a owl:Class.
    <urn:x> a swrl:Variable. <urn:y> a swrl:Variable.
    [] a swrl:Imp; swrl:body (
      [a swrl:SameIndividualAtom; swrl:argument1 <urn:x>; swrl:argument2 <urn:y>]
      [a swrl:DifferentIndividualsAtom; swrl:argument1 <urn:y>; swrl:argument2 <urn:x>]
    ); swrl:head ([a swrl:ClassAtom; swrl:argument1 <urn:x>;
      swrl:classPredicate [a owl:Class; owl:complementOf <urn:C>]]).`;
  const ontology = await load(text, {}, "turtle");
  expect(ontology.getAxiomCount()).toBe(2);
  const rule = ruleOf(ontology);
  expect(rule.body.map((atom) => atom.kind)).toEqual([
    "SWRLSameIndividualAtom",
    "SWRLDifferentIndividualsAtom",
  ]);
  expect(rule.head[0].predicate.kind).toBe("OWLObjectComplementOf");
});

test("without a rule, an explicitly declared Variable class remains ordinary", async () => {
  const ontology = await load(
    `@prefix swrl: <http://www.w3.org/2003/11/swrl#>.
    @prefix owl: <http://www.w3.org/2002/07/owl#>.
    swrl:Variable a owl:Class. <urn:x> a owl:NamedIndividual, swrl:Variable.`,
    {},
    "turtle",
  );
  expect(ontology.getAxiomsByType("OWLClassAssertionAxiom").size).toBe(1);
  expect(ontology.getAxiomCount()).toBe(3);
});

const prefixes = `@prefix swrl: <http://www.w3.org/2003/11/swrl#>.
  @prefix owl: <http://www.w3.org/2002/07/owl#>.
  @prefix daml: <http://www.daml.org/2001/03/daml+oil#>.
  @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.`;

test.each([true, false])(
  "late declarations select a rule annotation independently of warnings (annotation axioms %s)",
  async (loadAnnotationAxioms) => {
    const text = `${prefixes}
      [] a swrl:Imp; <urn:p> "direct"; <urn:q> "data".
      <urn:s> <urn:p> "ordinary".
      <urn:p> a owl:DatatypeProperty, owl:AnnotationProperty.
      <urn:q> a owl:DatatypeProperty.`;
    const options = { collectWarnings: false, loadAnnotationAxioms };
    const ontology = await load(text, options, "turtle");
    const rule = ruleOf(ontology);
    expect(
      rule.annotations.map((a) => [a.property.iri.value, a.value.lexicalForm]),
    ).toEqual([["urn:p", "direct"]]);
    expect(
      [...ontology.getAxiomsByType("OWLAnnotationAssertionAxiom")].map(
        (a) => a.value.lexicalForm,
      ),
    ).toEqual(loadAnnotationAxioms ? ["ordinary"] : []);
    expect(ontology.getAxiomsByType("OWLDataPropertyAssertionAxiom").size).toBe(
      1,
    );
    await expect(
      load(text.replace('"direct"', "<urn:o>"), options, "turtle"),
    ).rejects.toMatchObject({
      code: "UNSUPPORTED_CONSTRUCT",
      construct: "urn:p",
    });
  },
);

test("the same predicate can be an atom field and an unrelated object assertion", async () => {
  const ontology = await load(
    `${prefixes}
    swrl:argument1 a owl:ObjectProperty.
    <urn:x> swrl:argument1 <urn:y>.
    <urn:v> a swrl:Variable.
    [] a swrl:Imp; swrl:body ([ a swrl:ClassAtom; swrl:classPredicate owl:Thing; swrl:argument1 <urn:v> ]).`,
    {},
    "turtle",
  );
  expect(ruleOf(ontology).body[0].argument.iri.value).toBe("urn:v");
  expect(
    [...ontology.getAxiomsByType("OWLObjectPropertyAssertionAxiom")].map(
      (a) => [a.subject.iri.value, a.property.iri.value, a.value.iri.value],
    ),
  ).toEqual([["urn:x", "http://www.w3.org/2003/11/swrl#argument1", "urn:y"]]);
});

test("normalized type, predicate and resource aliases are claimed once across an entire rule", async () => {
  const ontology = await load(
    `${prefixes}
    <urn:v> daml:type swrl:Variable.
    [] a swrl:Imp; daml:type swrl:Imp; rdfs:label "x"; daml:label "x";
      swrl:body ([ daml:type swrl:ClassAtom; swrl:classPredicate daml:Thing, owl:Thing; swrl:argument1 <urn:v> ]).`,
    {},
    "turtle",
  );
  const rule = ruleOf(ontology);
  expect(ontology.getAxiomCount()).toBe(1);
  expect(rule.body[0].predicate.iri.value).toBe(
    "http://www.w3.org/2002/07/owl#Thing",
  );
  expect(rule.annotations.map((a) => a.property.iri.value)).toEqual([
    "http://www.w3.org/2000/01/rdf-schema#label",
  ]);
});

test("a rule-free anonymous individual still asserts the Variable class after RDF/XML storage", async () => {
  const source = new api.StringDocumentSource(
    "Ontology(Declaration(Class(<http://www.w3.org/2003/11/swrl#Variable>)) ClassAssertion(<http://www.w3.org/2003/11/swrl#Variable> _:x))",
    { format: "functional" },
  );
  const manager = api.OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const original = await manager.loadOntologyFromOntologyDocument(source, {
    parsingMode: "compatible",
  });
  const target = new api.StringDocumentTarget();
  await manager.saveOntology(original, api.OWLDocumentFormats.RDF_XML, target);
  const reloaded = await load(target.toString());
  const assertions = [...reloaded.getAxiomsByType("OWLClassAssertionAxiom")];
  expect(assertions).toHaveLength(1);
  expect(assertions[0].individual.kind).toBe("OWLAnonymousIndividual");
  expect(assertions[0].classExpression.iri.value).toBe(
    "http://www.w3.org/2003/11/swrl#Variable",
  );
});
