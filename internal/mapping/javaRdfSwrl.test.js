import { expect, jest, test } from "@jest/globals";
import { scopedSwrlCases } from "../../util/owlapi-reference/scoped-swrl-fixtures.mjs";

const fixtures = new Map(
  (await scopedSwrlCases()).map(({ id, text }) => [id, text]),
);
const seam = "../behavior/javaRdfTraversal.js";
let api, CompactRdfGraph;
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
try {
  await jest.isolateModulesAsync(async () => {
    api = await import("../../index.js");
    ({ CompactRdfGraph } = await import("../rdfjs/compactRdfGraph.js"));
  });
} finally {
  jest.unstable_unmockModule(seam);
}

async function load(text, options = {}, format = "rdfxml", unparsed = []) {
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
  expect(metadata.getUnparsedTriples()).toEqual(unparsed);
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

test.each([true, false])(
  "RDF/XML preserves an anonymous Variable class assertion (declared %s)",
  async (declared) => {
    const declaration = declared
      ? "Declaration(Class(<http://www.w3.org/2003/11/swrl#Variable>))"
      : "";
    const source = new api.StringDocumentSource(
      `Ontology(${declaration} ClassAssertion(<http://www.w3.org/2003/11/swrl#Variable> _:x))`,
      { format: "functional" },
    );
    const manager = api.OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const original = await manager.loadOntologyFromOntologyDocument(source, {
      parsingMode: "compatible",
    });
    const target = new api.StringDocumentTarget();
    await manager.saveOntology(
      original,
      api.OWLDocumentFormats.RDF_XML,
      target,
    );
    const reloaded = await load(target.toString());
    const assertions = [...reloaded.getAxiomsByType("OWLClassAssertionAxiom")];
    expect(assertions).toHaveLength(1);
    expect(assertions[0].individual.kind).toBe("OWLAnonymousIndividual");
    expect(assertions[0].classExpression.iri.value).toBe(
      "http://www.w3.org/2003/11/swrl#Variable",
    );
  },
);

test.each(["<urn:rule>", "_:rule"])(
  "only reached atom and list types and named bindings belong to rule syntax on %s",
  async (owner) => {
    const text = `${prefixes}
 @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>.
 swrl:Variable a owl:Class.
 _:other a swrl:Variable.
 <urn:v> a swrl:Variable.
 <urn:x> a swrl:ClassAtom.
 ${owner} a swrl:Imp; swrl:body [a swrl:AtomList; rdf:first <urn:atom>; rdf:rest rdf:nil].
 <urn:atom> a swrl:ClassAtom; swrl:classPredicate owl:Thing; swrl:argument1 <urn:v>.`;
    // The released named Turtle owner leaves three links for ordinary
    // dispatch. Both spellings preserve the two unrelated JS assertions.
    const remapped = owner === "<urn:rule>";
    const maxAxioms = remapped ? 7 : 4;
    const ontology = await load(text, { maxAxioms }, "turtle");
    expect(ontology.getAxiomsByType("SWRLRule").size).toBe(1);
    expect([...ontology.getAxiomsByType("SWRLRule")][0].body).toHaveLength(
      remapped ? 0 : 1,
    );
    const fields = [...ontology.getAxiomsByType("OWLAnnotationAssertionAxiom")]
      .map((a) => a.property.iri.value)
      .sort();
    expect(fields).toEqual(
      remapped
        ? ["argument1", "body", "classPredicate"].map(
            (local) => "http://www.w3.org/2003/11/swrl#" + local,
          )
        : [],
    );
    const assertions = [...ontology.getAxiomsByType("OWLClassAssertionAxiom")];
    expect(
      assertions
        .map((a) => [
          a.classExpression.iri.value,
          a.individual.iri?.value ?? a.individual.kind,
        ])
        .sort(),
    ).toEqual([
      ["http://www.w3.org/2003/11/swrl#ClassAtom", "urn:x"],
      ["http://www.w3.org/2003/11/swrl#Variable", "OWLAnonymousIndividual"],
    ]);
    await expect(
      load(text, { maxAxioms: maxAxioms - 1 }, "turtle"),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxAxioms",
    });
  },
);

test.each([true, false])(
  "inferred reflexivity cannot displace the authored rule annotation (annotation axioms %s)",
  async (loadAnnotationAxioms) => {
    const text = `${prefixes} <urn:p> a owl:AnnotationProperty, owl:ReflexiveProperty.
 [] a swrl:Imp; <urn:p> "x".`;
    const options = {
      maxAxioms: 3,
      loadAnnotationAxioms,
      collectWarnings: false,
    };
    const ontology = await load(text, options, "turtle");
    expect(
      ruleOf(ontology).annotations.map((a) => [
        a.property.iri.value,
        a.value.lexicalForm,
      ]),
    ).toEqual([["urn:p", "x"]]);
    expect(
      ontology.getAxiomsByType("OWLReflexiveObjectPropertyAxiom").size,
    ).toBe(1);
    await expect(
      load(text.replace('"x"', "<urn:o>"), options, "turtle"),
    ).rejects.toMatchObject({
      code: "UNSUPPORTED_CONSTRUCT",
      construct: "urn:p",
    });
  },
);

test.each([true, false])(
  "ordinary resource predicates reach dispatch unless they identify rule annotations (annotation axioms %s)",
  async (loadAnnotationAxioms) => {
    const options = { loadAnnotationAxioms, collectWarnings: false };
    const text = `${prefixes} <urn:rule> a swrl:Imp; owl:note <urn:o>; owl:1note <urn:o>; <urn:note> <urn:o>.`;
    const ontology = await load(text, options, "turtle", [
      {
        subject: { termType: "NamedNode", value: "urn:rule" },
        predicate: {
          termType: "NamedNode",
          value: "http://www.w3.org/2002/07/owl#note",
        },
        object: { termType: "NamedNode", value: "urn:o" },
      },
    ]);
    expect(ruleOf(ontology).annotations).toEqual([]);
    expect(
      [...ontology.getAxiomsByType("OWLAnnotationAssertionAxiom")]
        .map((a) => a.property.iri.value)
        .sort(),
    ).toEqual(
      loadAnnotationAxioms
        ? ["http://www.w3.org/2002/07/owl#1note", "urn:note"]
        : [],
    );
    for (const predicate of ["owl:1note", "rdfs:label"]) {
      const declaration =
        predicate === "owl:1note" ? "owl:1note a owl:AnnotationProperty." : "";
      await expect(
        load(
          `${prefixes} ${declaration} [] a swrl:Imp; ${predicate} <urn:o>.`,
          options,
          "turtle",
        ),
      ).rejects.toMatchObject({ code: "UNSUPPORTED_CONSTRUCT" });
    }
  },
);

test.each([true, false])(
  "shared atom fields and absent terminator links each use one indexed subject read (named %s)",
  async (named) => {
    const n = 8;
    const text = `${prefixes}
 @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>.
 <urn:v> a swrl:Variable.
 <urn:atom> a swrl:ClassAtom; swrl:classPredicate owl:Thing; swrl:argument1 <urn:v>.
 ${Array.from({ length: n }, (_, i) => `${named ? "<urn:r" + i + ">" : "_:r" + i} a swrl:Imp; swrl:body [ rdf:first <urn:atom>; rdf:rest <urn:end> ].`).join("\n")}
 <urn:end> <urn:other> ${Array.from({ length: n }, (_, i) => `<urn:x${i}>`).join(", ")} .`;
    const scans = new Map([
      ["urn:end", 0],
      ["urn:atom", 0],
    ]);
    const read = CompactRdfGraph.prototype.matchingStatementsJava;
    const hook = jest
      .spyOn(CompactRdfGraph.prototype, "matchingStatementsJava")
      .mockImplementation(function (subject, ...args) {
        const iri = subject?.value;
        if (scans.has(iri)) scans.set(iri, scans.get(iri) + 1);
        return read.call(this, subject, ...args);
      });
    try {
      const ontology = await load(
        text,
        { collectWarnings: false, loadAnnotationAxioms: false, maxAxioms: 1 },
        "turtle",
      );
      expect(ruleOf(ontology).body).toHaveLength(named ? 0 : 1);
      expect([...scans.values()]).toEqual([1, 1]);
    } finally {
      hook.mockRestore();
    }
  },
);
