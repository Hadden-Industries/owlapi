import { afterAll, expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const gate = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(gate, () => ({ javaTraversalEnabled: () => true }));
const api = await import("../../index.js");
afterAll(() => jest.unstable_unmockModule(gate));

const swrl = "http://www.w3.org/2003/11/swrl#";
const owl = "http://www.w3.org/2002/07/owl#";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
async function load(text, maxExpressionDepth) {
  const xml = text.startsWith("<rdf:RDF");
  const manager = api.OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const body = xml
    ? text
    : prefixes + `@prefix swrl: <${swrl}>. :v a swrl:Variable . ` + text;
  const ontology = await manager.loadOntologyFromOntologyDocument(
    new api.StringDocumentSource(body, {
      format: xml ? "rdfxml" : "turtle",
      documentIRI: "urn:roles:document",
    }),
    { parsingMode: "compatible", maxExpressionDepth },
  );
  expect(
    manager
      .getOntologyFormat(ontology)
      .getOntologyLoaderMetaData()
      .getUnparsedTriples(),
  ).toEqual([]);
  return ontology;
}
const wrapper = (content) =>
  `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}" xmlns:swrl="${swrl}"><swrl:Variable rdf:about="urn:roles:v"/>${content}</rdf:RDF>`;
const turtleRule = (owner, predicate) =>
  `_:${owner} a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate ${predicate}; swrl:argument1 :v]).`;
const xmlRule = (owner, field) =>
  `<swrl:Imp rdf:about="urn:roles:${owner}"><swrl:body rdf:parseType="Collection"><swrl:ClassAtom>
  <swrl:classPredicate${field}<swrl:argument1 rdf:resource="urn:roles:v"/></swrl:ClassAtom></swrl:body></swrl:Imp>`;
const predicates = (ontology) =>
  [...ontology.getAxiomsByType("SWRLRule")].map(
    (rule) => rule.body[0].predicate,
  );
const depthError = (limit) => ({
  code: "RESOURCE_LIMIT_EXCEEDED",
  resource: "maxExpressionDepth",
  limit,
  observed: limit + 1,
});

test("a consuming class atom uses the earlier eager universal after its slot changes", async () => {
  const text =
    ":q a owl:ObjectProperty . _:x owl:onProperty :q; owl:allValuesFrom :A . " +
    "_:x owl:onProperty :t; owl:allValuesFrom :B . " +
    turtleRule("r", "_:x");
  const [universal] = predicates(await load(text, 1));
  expect(universal.toStructuralTuple()).toEqual([
    "OWLObjectAllValuesFrom",
    ["OWLObjectProperty", ["IRI", "urn:roles:q"]],
    ["OWLClass", ["IRI", "urn:roles:A"]],
  ]);
  await expect(load(text, 0)).rejects.toMatchObject(depthError(0));
});

test.each(["a", "daml:type", "draft:type", "draft2:type"])(
  "detached %s validates a repeated physical facet once",
  async (type) => {
    const make = jest.spyOn(
      api.OWLDataFactory.prototype,
      "getOWLFacetRestriction",
    );
    try {
      const text =
        prefixes +
        `@prefix swrl: <${swrl}>. @prefix daml: <http://www.daml.org/2001/03/daml+oil#>.
        @prefix draft: <http://www.w3.org/2006/12/owl11#>.
        @prefix draft2: <http://www.w3.org/2006/12/owl2#>.
        :v a swrl:Variable . :p a owl:DatatypeProperty .
        _:facet xsd:minInclusive 2; :other :A, :B .
        :r ${type} swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:argument1 :v;
          swrl:classPredicate [draft:type owl:Restriction; draft:onProperty :p;
            draft:someValuesFrom [draft:type rdfs:Datatype; draft:onDatatype xsd:integer;
              draft:withRestrictions (_:facet _:facet _:facet)]]]) .`;
      const manager = api.OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        new api.StringDocumentSource(text, { format: "turtle" }),
        { parsingMode: "compatible", maxRdfListLength: 3 },
      );
      expect([...ontology.getAxiomsByType("SWRLRule")][0].body).toHaveLength(0);
      expect(make).toHaveBeenCalledTimes(1);
    } finally {
      make.mockRestore();
    }
  },
);

test.each(["turtle", "rdfxml"])(
  "%s charges the inner complement at each use, independent of rule order",
  async (format) => {
    const xml = format === "rdfxml";
    for (const [shallow, deep] of [
      ["z", "q"],
      ["q", "z"],
    ]) {
      const text = xml
        ? wrapper(
            '<owl:Class rdf:nodeID="inner"><owl:complementOf rdf:resource="urn:roles:C"/></owl:Class>' +
              xmlRule(
                deep,
                '><owl:Class><owl:complementOf rdf:nodeID="inner"/></owl:Class></swrl:classPredicate>',
              ) +
              xmlRule(shallow, ' rdf:nodeID="inner"/>'),
          )
        : `_:inner a owl:Class; owl:complementOf :C .
     ${turtleRule(deep, "[ a owl:Class; owl:complementOf _:inner ]")}
     ${turtleRule(shallow, "_:inner")}`;
      const accepted = predicates(await load(text, 2));
      expect(accepted).toHaveLength(2);
      const outer = accepted.find(
        (c) => c.operand.kind === "OWLObjectComplementOf",
      );
      expect(outer.operand).toBe(accepted.find((c) => c !== outer));
      await expect(load(text, 1)).rejects.toMatchObject(depthError(1));
    }
  },
);

test.each(["turtle", "rdfxml"])(
  "%s translates the inverse once for the rule predicate and later chain",
  async (format) => {
    const text =
      format === "rdfxml"
        ? wrapper(
            '<rdf:Description rdf:nodeID="i"><owl:inverseOf rdf:resource="urn:roles:q"/></rdf:Description>' +
              xmlRule(
                "q",
                '><owl:Restriction><owl:onProperty rdf:nodeID="i"/><owl:someValuesFrom rdf:resource="urn:roles:C"/></owl:Restriction></swrl:classPredicate>',
              ) +
              '<rdf:Description rdf:about="urn:roles:z"><owl:propertyChainAxiom rdf:parseType="Collection"><rdf:Description rdf:about="urn:roles:p"/><rdf:Description rdf:nodeID="i"/></owl:propertyChainAxiom></rdf:Description>',
          )
        : `_:i owl:inverseOf :q .
   ${turtleRule("q", "[ a owl:Restriction; owl:onProperty _:i; owl:someValuesFrom :C ]")}
   :z owl:propertyChainAxiom (:p _:i) .`;
    await expect(load(text, 1)).rejects.toMatchObject(depthError(1));
    const inverse = jest.spyOn(
      api.OWLDataFactory.prototype,
      "getOWLObjectInverseOf",
    );
    try {
      const ontology = await load(text, 2);
      expect(ontology.getAxiomCount()).toBe(2);
      const [predicate] = predicates(ontology);
      const [chain] = ontology.getAxiomsByType("OWLSubPropertyChainOfAxiom");
      expect(predicate.kind).toBe("OWLObjectSomeValuesFrom");
      expect(predicate.property).toBe(chain.chain[1]);
      expect(predicate.property.kind).toBe("OWLObjectInverseOf");
      expect(inverse).toHaveBeenCalledTimes(1);
    } finally {
      inverse.mockRestore();
    }
  },
);

test("a cached restriction retains the inverse operand's deeper path", async () => {
  for (const [shallow, deep] of [
    ["q", "z"],
    ["z", "q"],
  ]) {
    const text = `_:i owl:inverseOf :p .
      _:r a owl:Restriction; owl:onProperty _:i; owl:someValuesFrom :C .
      ${turtleRule(shallow, "_:r")}
      ${turtleRule(deep, "[ a owl:Class; owl:complementOf _:r ]")}`;
    const accepted = predicates(await load(text, 3));
    const nested = accepted.find((c) => c.kind === "OWLObjectComplementOf");
    expect(nested.operand).toBe(
      accepted.find((c) => c.kind === "OWLObjectSomeValuesFrom"),
    );
    await expect(load(text, 2)).rejects.toMatchObject(depthError(2));
  }
});

test.each(["turtle", "rdfxml"])(
  "%s keeps both declarations and uses the literal's data property role",
  async (format) => {
    const text =
      format === "rdfxml"
        ? wrapper(
            '<owl:ObjectProperty rdf:about="urn:roles:p"/><owl:DatatypeProperty rdf:about="urn:roles:p"/>' +
              xmlRule(
                "q",
                '><owl:Restriction><owl:onProperty rdf:resource="urn:roles:p"/><owl:hasValue>v</owl:hasValue></owl:Restriction></swrl:classPredicate>',
              ),
          )
        : `:p a owl:ObjectProperty, owl:DatatypeProperty .
   ${turtleRule("q", '[ a owl:Restriction; owl:onProperty :p; owl:hasValue "v" ]')}`;
    const ontology = await load(text, 1);
    expect(
      [...ontology.getAxiomsByType("OWLDeclarationAxiom")]
        .map((a) => a.entity.kind)
        .sort(),
    ).toEqual(["OWLDataProperty", "OWLObjectProperty"]);
    expect(predicates(ontology)).toMatchObject([
      {
        kind: "OWLDataHasValue",
        property: { kind: "OWLDataProperty", iri: { value: "urn:roles:p" } },
        value: { lexicalForm: "v" },
      },
    ]);
  },
);

const stringRange = [
  "OWLDatatype",
  ["IRI", "http://www.w3.org/2001/XMLSchema#string"],
];
const errorRange = [
  "OWLDatatype",
  [
    "IRI",
    expect.stringMatching(
      /^http:\/\/org\.semanticweb\.owlapi\/error#Error\d+$/u,
    ),
  ],
];
const dataComplement = (filler) => ["OWLDataComplementOf", filler];
const some = (filler) =>
  `[ a owl:Restriction; owl:onProperty :d; owl:someValuesFrom ${filler} ]`;
const dataSome = (filler) => [
  "OWLDataSomeValuesFrom",
  [["OWLDataProperty", ["IRI", "urn:roles:d"]]],
  filler,
];

function expectDepthAxioms(ontology, expressions) {
  const expected = expressions.map((expression) => [
    "SWRLRule",
    [["SWRLClassAtom", expression, ["SWRLVariable", ["IRI", "urn:roles:v"]]]],
    [],
    [],
  ]);
  expect([...ontology.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
    expect.arrayContaining([
      ["OWLDeclarationAxiom", ["OWLDataProperty", ["IRI", "urn:roles:d"]], []],
      ...expected,
    ]),
  );
  expect(ontology.getAxiomCount()).toBe(3);
}

test.each([
  ["z", "q", 2, dataComplement(stringRange), dataComplement(errorRange)],
  ["q", "z", 3, errorRange, dataComplement(dataComplement(stringRange))],
])(
  "independent data-range acquisitions in %s/%s order reach depth %i",
  async (shallow, deep, depth, shallowFiller, deepFiller) => {
    const text = `:d a owl:DatatypeProperty . _:range a rdfs:Datatype; owl:datatypeComplementOf xsd:string .
     ${turtleRule(shallow, some("_:range"))}
     ${turtleRule(deep, some("[ a rdfs:Datatype; owl:datatypeComplementOf _:range ]"))}`;
    expectDepthAxioms(await load(text, depth), [
      dataSome(shallowFiller),
      dataSome(deepFiller),
    ]);
    await expect(load(text, depth - 1)).rejects.toMatchObject(
      depthError(depth - 1),
    );
  },
);

test.each([
  ["z", "q"],
  ["q", "z"],
])(
  "one completed class keeps its selected data range and height in %s/%s order",
  async (shallow, deep) => {
    const text = `:d a owl:DatatypeProperty . _:range a rdfs:Datatype; owl:datatypeComplementOf xsd:string .
     _:selected a owl:Restriction; owl:onProperty :d; owl:someValuesFrom _:range .
     ${turtleRule(shallow, "_:selected")}
     ${turtleRule(deep, "[ owl:complementOf _:selected ]")}`;
    const selected = dataSome(dataComplement(stringRange));
    expectDepthAxioms(await load(text, 3), [
      selected,
      ["OWLObjectComplementOf", selected],
    ]);
    await expect(load(text, 2)).rejects.toMatchObject(depthError(2));
  },
);
