import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
import { traversalInventory } from "../../util/owlapi-reference/java-traversal-observation.mjs";

const seam = "../behavior/javaRdfTraversal.js";
const pair = ":q a owl:ObjectProperty, owl:DatatypeProperty";
const load = async (body, collectWarnings = true) => {
  const { OWLManager, StringDocumentSource } = await import("../../index.js");
  const { documents, ontology } = await OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  }).loadOntologyGraphFromOntologyDocument(
    new StringDocumentSource(prefixes + body, { contentType: "text/turtle" }),
    { parsingMode: "compatible", collectWarnings },
  );
  return {
    warnings: documents[0].context.diagnostics.filter((d) =>
      d.code.startsWith("RDF_PROPERTY_CATEGORY_PUNNING"),
    ),
    kinds: [...ontology.getAxioms()].map((a) => a.kind).sort(),
  };
};

async function candidate(run) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(run);
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

test("a precedence warning leaves both functional roles available, even with repeated declarations", async () => {
  await candidate(async () => {
    const body = pair + ", owl:FunctionalProperty . :q a owl:ObjectProperty .";
    const result = await load(body);
    expect(result.warnings).toEqual([
      {
        code: "RDF_PROPERTY_CATEGORY_PUNNING",
        declaredCategories: ["data", "object"],
        evidence: "precedence",
        iri: "urn:roles:q",
        message: "An IRI was declared in more than one OWL property category",
        resolvedCategory: "data",
        severity: "warning",
      },
    ]);
    expect(result.kinds).toEqual([
      "OWLDeclarationAxiom",
      "OWLDeclarationAxiom",
      "OWLFunctionalDataPropertyAxiom",
      "OWLFunctionalObjectPropertyAxiom",
    ]);
    expect(await load(body, false)).toEqual({
      warnings: [],
      kinds: result.kinds,
    });
  });
});

test.each([
  [
    ":q a owl:AnnotationProperty, owl:DatatypeProperty ; rdfs:range xsd:string .",
    "precedence",
    "annotation",
  ],
  [
    ":q a owl:AnnotationProperty, owl:ObjectProperty .",
    "precedence",
    "object",
    "_UNEVIDENCED",
  ],
  [pair + " ; rdfs:range :A . :A a owl:Class .", "range", "object"],
  [pair + " ; rdfs:range :A . :A a rdfs:Datatype .", "range", "data"],
  [pair + " ; rdfs:range :A . :z owl:onDataRange :A .", "range", "data"],
  [
    pair + " ; rdfs:range xsd:string . :z owl:onClass xsd:string .",
    "range",
    "object",
  ],
  [
    ":i a xsd:string . " + pair + " ; rdfs:range xsd:string .",
    "range",
    "object",
  ],
  [
    pair + ", owl:TransitiveProperty ; rdfs:range xsd:string .",
    "range",
    "data",
  ],
  [pair + ", owl:TransitiveProperty .", "characteristic", "object"],
  [
    pair + " ; rdfs:subPropertyOf :s . :s a owl:ObjectProperty .",
    "inferred",
    "object",
  ],
  [
    pair +
      " ; owl:equivalentProperty :s . :s rdfs:subPropertyOf :p . :p a owl:ObjectProperty .",
    "inferred",
    "object",
  ],
])(
  "compatible warning matches the documented property evidence in %s",
  async (body, evidence, resolvedCategory, suffix = "") => {
    const { warnings } = await load(body);
    expect(warnings).toEqual([
      expect.objectContaining({
        code: "RDF_PROPERTY_CATEGORY_PUNNING" + suffix,
        evidence,
        resolvedCategory,
      }),
    ]);
    await candidate(async () => {
      expect((await load(body)).warnings).toEqual(warnings);
      const { observeDirect } =
        await import("../../util/owlapi-reference/java-traversal-direct.mjs");
      const entry = traversalInventory([
        { id: "punning", text: prefixes + body, format: "turtle" },
      ]).find(
        (e) =>
          e.request.format === "turtle" &&
          e.transport === "stream" &&
          e.mode === "compatible",
      );
      const result = await observeDirect(entry);
      expect(result.failure).toBeNull();
      expect(
        result.diagnostics.filter((d) =>
          d.code.startsWith("RDF_PROPERTY_CATEGORY_PUNNING"),
        ),
      ).toEqual(warnings);
    });
  },
);

test("overlapping declaration paths share one index and never use a warning as a new declaration", async () => {
  const body =
    pair +
    " ; rdfs:subPropertyOf :s ; rdfs:range :A . " +
    ":s a owl:ObjectProperty, owl:DatatypeProperty . :p a owl:DatatypeProperty ; rdfs:subPropertyOf :q .";
  const { warnings } = await load(body);
  expect(warnings.map((w) => [w.iri, w.evidence, w.resolvedCategory])).toEqual([
    ["urn:roles:q", "range", "object"],
    ["urn:roles:s", "inferred", "data"],
  ]);
  await candidate(async () => {
    const { PropertyEvidence } = await import("./propertyCategoryPunning.js");
    const relate = jest.spyOn(PropertyEvidence.prototype, "relate");
    try {
      expect((await load(body)).warnings).toEqual(warnings);
      expect(relate).toHaveBeenCalledTimes(2);
      expect(
        (
          await load(
            ":q a owl:ObjectProperty . _:x a owl:Restriction ; owl:onProperty :q ; owl:someValuesFrom xsd:string .",
          )
        ).warnings,
      ).toEqual([]);
    } finally {
      relate.mockRestore();
    }
  });
});

const classRecovery = {
  code: "RDF_RDFS_CLASS",
  iri: "urn:roles:C",
  severity: "warning",
  message:
    "A class was declared with rdfs:Class and was recovered as an OWL class",
};
const propertyRecovery = (resolvedCategory) => ({
  code: "RDF_UNTYPED_PROPERTY",
  iri: "urn:roles:p",
  resolvedCategory,
  severity: "warning",
  message:
    "A property was declared only as rdf:Property and its category was recovered from its range",
});
const annotationRecovery = {
  code: "RDF_UNDECLARED_ANNOTATION_PROPERTY",
  iri: "urn:roles:note",
  severity: "warning",
  message:
    "A property used in an assertion was undeclared and was taken as an annotation property",
};
const pAnnotation = { ...annotationRecovery, iri: "urn:roles:p" };
const markerUse = '; :note :a . :x :p "v" .';
const daml = "@prefix daml: <http://www.daml.org/2001/03/daml+oil#> .\n";
const malformed = {
  ...propertyRecovery("data"),
  message:
    "A malformed rdfs:Property type was recovered from the property's range",
};
const classRange = {
  code: "RDF_OWL_FULL_DATA_PROPERTY_RANGE_AS_CLASS",
  severity: "warning",
  property: "urn:roles:p",
  range: "urn:roles:C",
  message:
    "An OWL Full data-property range encoded as a class expression was reconstructed as an object-property range",
};
const punning = (resolvedCategory) => ({
  code: "RDF_PROPERTY_CATEGORY_PUNNING",
  severity: "warning",
  declaredCategories: ["data", "object"],
  evidence: "range",
  iri: "urn:roles:p",
  resolvedCategory,
  message: "An IRI was declared in more than one OWL property category",
});
const reuse = {
  code: "RDF_PROPERTY_CATEGORY_REUSE",
  severity: "warning",
  iri: "urn:roles:p",
  existingCategories: ["data"],
  requestedCategory: "object",
  message:
    "A property was reused in another OWL property category for this axiom",
};

test.each([
  [":C a rdfs:Class .", [classRecovery]],
  ["owl:Thing a rdfs:Class .", []],
  ["owl:Nothing a rdfs:Class .", []],
  ["rdfs:Literal a rdfs:Class .", []],
  ["owl:Thing a rdfs:Class; :note :a .", [annotationRecovery]],
  ["owl:Nothing a rdfs:Class; :note :a .", [annotationRecovery]],
  [
    "owl:Thing a rdfs:Class . :C a rdfs:Class . owl:Nothing a rdfs:Class .",
    [classRecovery],
  ],
  [":C a owl:Class, rdfs:Class .", []],
  [":C a rdfs:Class, owl:Class .", []],
  [":C a rdfs:Class, rdfs:Datatype .", []],
  [":C a rdfs:Class, rdfs:Datatype; :note :a .", []],
  ["rdfs:Literal a rdfs:Class; :note :a .", []],
  ["rdf:langString a rdfs:Class; :note :a .", []],
  ["rdf:XMLLiteral a rdfs:Class; :note :a .", []],
  ["rdfs:Literal a rdfs:Datatype, rdfs:Class; :note :a .", []],
  ["rdfs:Literal a owl:Class; :note :a .", [annotationRecovery]],
  [
    "xsd:string a rdfs:Class; :note :a .",
    [
      { ...classRecovery, iri: "http://www.w3.org/2001/XMLSchema#string" },
      annotationRecovery,
    ],
  ],
  [":p a rdf:Property .", []],
  [":p a rdf:Property; :note :a .", [annotationRecovery]],
  [":p a rdfs:Property, rdf:Property" + markerUse, [annotationRecovery]],
  [":p a rdf:Property, rdfs:Property" + markerUse, [annotationRecovery]],
  [
    ":p a rdfs:Property, rdfs:Property, rdf:Property" + markerUse,
    [annotationRecovery],
  ],
  [":p a rdfs:Property, rdfs:Property" + markerUse, [pAnnotation]],
  [":q a rdf:Property . :p a rdfs:Property" + markerUse, [pAnnotation]],
  [
    ":p a rdfs:Property" + markerUse + " :p a rdf:Property .",
    [annotationRecovery],
  ],
  [
    daml + ":p a rdfs:Property" + markerUse + " :p daml:type rdf:Property .",
    [annotationRecovery],
  ],
  [
    ":p a rdfs:Property, rdf:Property" + markerUse + " _:r owl:onProperty :p .",
    [pAnnotation],
  ],
  [
    ":p a rdfs:Property, rdf:Property, owl:DatatypeProperty" + markerUse,
    [annotationRecovery],
  ],
  [":p a rdfs:Property, rdf:Property; rdfs:range xsd:string .", [malformed]],
  [
    ":p a rdf:Property, rdfs:Property; rdfs:range xsd:string .",
    [propertyRecovery("data")],
  ],
  [":p a rdf:Property . :C a owl:Class; :p :a .", []],
  [":p rdfs:range xsd:string . :C a owl:Class; :p :a .", []],
  [":p rdfs:range xsd:string .", []],
  [":p a rdf:Property; rdfs:range xsd:string .", [propertyRecovery("data")]],
  [":p rdfs:range :A; a rdf:Property .", [propertyRecovery("object")]],
  [":p a rdf:Property; rdfs:range :C,xsd:string .", [propertyRecovery("data")]],
  [":p a rdf:Property; rdfs:range xsd:string; a owl:DatatypeProperty .", []],
  [
    daml + ":p a rdf:Property; daml:range xsd:string .",
    [propertyRecovery("data")],
  ],
  [
    daml + ":p a rdf:Property; daml:range xsd:string; rdfs:range xsd:string .",
    [propertyRecovery("data")],
  ],
  [
    daml + ":p a owl:ObjectProperty, owl:DatatypeProperty; daml:range :A .",
    [punning("object")],
  ],
  [
    daml +
      ":p a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range :A . :A daml:type rdfs:Datatype .",
    [punning("data")],
  ],
  [
    daml +
      ":p a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range xsd:string . xsd:string rdf:type daml:Class .",
    [punning("object")],
  ],
  [":p a owl:DatatypeProperty; rdfs:range :C . :C a owl:Class .", [classRange]],
  [":p a owl:DatatypeProperty; rdfs:range :C .", [classRange]],
  [":p a owl:DatatypeProperty; rdfs:range xsd:string .", []],
  [
    ":p a owl:DatatypeProperty, owl:ObjectProperty, owl:InverseFunctionalProperty; rdfs:range rdfs:Literal .",
    [punning("data"), reuse],
  ],
  [":p a owl:DatatypeProperty, owl:ReflexiveProperty .", [reuse]],
  [":p a owl:InverseFunctionalProperty .", []],
  [":p a rdfs:Property; rdfs:range xsd:string .", [malformed]],
  [
    ":p a rdfs:Property; rdfs:range :C .",
    [{ ...malformed, resolvedCategory: "object" }],
  ],
  [":p a rdfs:Property .", []],
  [":p a rdfs:Property, owl:DatatypeProperty; rdfs:range xsd:string .", []],
  ["owl:Thing :note :a .", [annotationRecovery]],
  ["owl:Nothing :note :a .", [annotationRecovery]],
  [":p a owl:ReflexiveProperty; :note :a .", [annotationRecovery]],
  [":p owl:inverseOf :other; :note :a .", [annotationRecovery]],
  [":other owl:inverseOf :p . :p :note :a .", [annotationRecovery]],
  [":p a owl:NamedIndividual; :note :a .", []],
  [":C :note :a, :b; a owl:Class .", [annotationRecovery]],
  [":C a owl:ObjectProperty; :note :a .", [annotationRecovery]],
  [":C a owl:Class; :note :a . :note a owl:AnnotationProperty .", []],
  [":C :note :a .", []],
])(
  "compatible diagnostics describe authored evidence once for %s",
  async (body, expected) => {
    await observeRecovery(body, ({ diagnostics, unparsed, quiet }) => {
      expect(diagnostics).toEqual(quiet ? [] : expected);
      expect(unparsed).toEqual([]);
    });
  },
);

async function observeRecovery(body, check, format = "turtle") {
  await candidate(async () => {
    const { observeDirect } =
      await import("../../util/owlapi-reference/java-traversal-direct.mjs");
    const { OWLManager, StringDocumentSource } = await import("../../index.js");
    const text = format === "turtle" ? prefixes + body : body;
    // The grouped inventory includes both independent warning switches.
    const entries = traversalInventory([
      { id: "group-recovery", format, text },
    ]);
    for (const entry of entries.filter(
      (e) =>
        e.request.format === format &&
        e.mode !== "default" &&
        e.transport === "stream",
    )) {
      const quiet = entry.mode.startsWith("quiet");
      const result = await observeDirect(entry);
      expect(result.failure).toBeNull();
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const { ontology, documents } =
        await manager.loadOntologyGraphFromOntologyDocument(
          new StringDocumentSource(text, {
            format,
            documentIRI: entry.request.documentIRI,
          }),
          {
            parsingMode: "compatible",
            collectWarnings: !quiet,
            loadAnnotationAxioms: entry.request.loadAnnotationAxioms,
          },
        );
      const metadata = manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData();
      for (const row of [
        result,
        {
          diagnostics: documents[0].context.diagnostics,
          unparsed: metadata.getUnparsedTriples(),
          axioms: [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
        },
      ])
        check({
          ...row,
          quiet,
          annotations: entry.request.loadAnnotationAxioms,
          diagnostics: row.diagnostics.filter(
            (d) => d.code !== "RDF_DATASET_GRAPHS_MERGED",
          ),
        });
    }
  });
}

test("anonymous literal recovery identifies each published assertion", async () => {
  await observeRecovery(
    '_:b :note "x","y" .',
    ({ diagnostics, unparsed, axioms, quiet, annotations }) => {
      expect(unparsed).toEqual([]);
      expect(axioms).toHaveLength(annotations ? 2 : 0);
      if (!annotations || quiet) expect(diagnostics).toEqual([]);
      else {
        for (const axiom of axioms)
          expect(axiom[2][0]).toBe("OWLAnonymousIndividual");
        expect(diagnostics).toEqual(
          axioms.map((a) => ({
            ...annotationRecovery,
            subject: a[2][2],
            message:
              "An assertion used an undeclared property and was kept as an annotation",
          })),
        );
      }
    },
  );
});

test.each([
  [":s rdf:value :v .", "RDF_UNCONSUMED_TRIPLE"],
  [":s a owl:Class; rdf:value :v .", "RDF_UNCONSUMED_OWL_TRIPLE"],
  [":s a owl:NamedIndividual; rdf:value :v .", "RDF_UNCONSUMED_OWL_TRIPLE"],
  [":s xsd:string :v .", "RDF_UNCONSUMED_TRIPLE"],
  [":s owl:unknown :v .", "RDF_UNCONSUMED_OWL_TRIPLE"],
  ["_:b rdf:value owl:Class .", "RDF_UNCONSUMED_OWL_TRIPLE"],
])(
  "residual significance uses the predicate and endpoint roles in %s",
  async (body, code) => {
    await observeRecovery(body, ({ diagnostics, unparsed, quiet }) => {
      expect(unparsed).toHaveLength(1);
      if (quiet) expect(diagnostics).toEqual([]);
      else
        expect(diagnostics).toMatchObject([
          { code, severity: "warning", quad: unparsed[0] },
        ]);
    });
  },
);

const iri = (name) => "urn:roles:" + name;
const qData = { ...punning("data"), iri: iri("q") };
const qObject = { ...punning("object"), iri: iri("q") };
const qRecovery = { ...propertyRecovery("data"), iri: iri("q") };
const qReuse = { ...reuse, iri: iri("q") };
const qRange =
  ":q a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range :A . ";
const annotationRange =
  ":q a owl:ObjectProperty, owl:AnnotationProperty; rdfs:range :A . ";
const objectEvidence = {
  ...qObject,
  declaredCategories: ["annotation", "object"],
};
const precedence = {
  ...objectEvidence,
  code: "RDF_PROPERTY_CATEGORY_PUNNING_UNEVIDENCED",
  evidence: "precedence",
};
const sibling = ":p rdfs:range xsd:string, :A .";
const link = ":p owl:inverseOf :q . ";
const qType = ":q a owl:DatatypeProperty .";
const dataRange = (row) =>
  expect(
    row.axioms.filter((a) => a[0] === "OWLDataPropertyRangeAxiom"),
  ).toHaveLength(3);
const inverse = (row) =>
  expect(row.axioms).toContainEqual([
    "OWLInverseObjectPropertiesAxiom",
    ["p", "q"].map((n) => ["OWLObjectProperty", ["IRI", iri(n)]]),
    [],
  ]);
const ordinary = "RDF_UNCONSUMED_TRIPLE";
const significant = "RDF_UNCONSUMED_OWL_TRIPLE";
const anonymous = (row) =>
  row.axioms
    .filter((a) => a[2]?.[0] === "OWLAnonymousIndividual")
    .map((a) => ({
      ...pAnnotation,
      subject: a[2][2],
      message:
        "An assertion used an undeclared property and was kept as an annotation",
    }));
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const owl = "http://www.w3.org/2002/07/owl#";
const string = "http://www.w3.org/2001/XMLSchema#string";
const xml = (children) =>
  `<rdf:RDF xmlns:rdf="${rdf}" xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#" xmlns:owl="${owl}" xmlns:r="urn:roles:">${children}</rdf:RDF>`;
const node = (name, fields) =>
  `<rdf:Description rdf:about="${iri(name)}">${fields}</rdf:Description>`;
const resource = (p, o) => `<${p} rdf:resource="${o}"/>`;
const qDataType = resource("rdf:type", owl + "DatatypeProperty");
const rangeA = resource("rdfs:range", iri("A"));

test.each([
  ["range-shared", qRange + sibling, [qData], dataRange],
  ["range-object-only", annotationRange + sibling, [objectEvidence]],
  ["range-object-first", sibling + " " + annotationRange, [objectEvidence]],
  [
    "range-direct-datatype",
    annotationRange + ":A a rdfs:Datatype . " + sibling,
    [precedence],
  ],
  [
    "range-own-witness",
    annotationRange + ":q rdfs:range xsd:string . " + sibling,
    [precedence],
  ],
  [
    "range-marker",
    ":q a rdf:Property; rdfs:range :A . " + sibling,
    [qRecovery],
    dataRange,
  ],
  [
    "range-reverse",
    qRange + ":p rdfs:range :A, xsd:string .",
    [qData],
    dataRange,
  ],
  ["range-missing", qRange + ":p rdfs:range :A .", [qObject]],
  ["range-disjoint", qRange + ":p rdfs:range xsd:string, :B .", [qObject]],
  ["range-class", qRange + sibling + " :A a owl:Class .", [qObject]],
  [
    "range-probe",
    ":q a rdf:Property ; :f xsd:string; rdfs:range :A .",
    [{ ...qRecovery, resolvedCategory: "object" }],
  ],
  [
    "range-xml",
    xml(
      node(
        "q",
        resource("rdf:type", owl + "ObjectProperty") + qDataType + rangeA,
      ) + node("p", resource("rdfs:range", string) + rangeA),
    ),
    [qData],
    dataRange,
  ],
  ["inverse-target", link + qType, [qReuse], inverse],
  [
    "inverse-source-order",
    link + ":r owl:inverseOf :s . " + qType + " :s a owl:DatatypeProperty .",
    [qReuse, { ...reuse, iri: iri("s") }],
    inverse,
  ],
  ["inverse-early", qType + " " + link.trimEnd(), [qReuse], inverse],
  [
    "inverse-annotation",
    link + ":q a owl:AnnotationProperty .",
    [{ ...qReuse, existingCategories: ["annotation"] }],
    inverse,
  ],
  ["inverse-compatible", link + ":q a owl:ObjectProperty .", [], inverse],
  ["inverse-duplicate", ":p owl:inverseOf :q,:q . " + qType, [qReuse], inverse],
  [
    "inverse-siblings",
    link + ":r owl:inverseOf :q . " + qType,
    [qReuse, qReuse],
    inverse,
  ],
  [
    "inverse-punned",
    link +
      ":q a owl:DatatypeProperty, owl:ObjectProperty; rdfs:range xsd:string .",
    [qData, qReuse],
    inverse,
  ],
  // Java also publishes the inverse when the data operand is the subject.
  ["inverse-source", link + ":p a owl:DatatypeProperty .", [reuse], inverse],
  [
    "inverse-both",
    link + qType + " :p a owl:DatatypeProperty .",
    [reuse, qReuse],
    inverse,
  ],
  ["inverse-reverse", ":q owl:inverseOf :p . " + qType, [qReuse], inverse],
  [
    "inverse-xml",
    xml(node("p", resource("owl:inverseOf", iri("q"))) + node("q", qDataType)),
    [qReuse],
    inverse,
  ],
  ["residual-string", ":s rdf:value xsd:string .", ordinary],
  ["datatype-subject", "xsd:string rdf:value :v .", ordinary],
  [
    "datatype-range-only",
    "xsd:string rdf:value :v . :p rdfs:range xsd:string .",
    ordinary,
  ],
  [
    "datatype-declared",
    "xsd:string rdf:value :v . xsd:string a rdfs:Datatype .",
    significant,
  ],
  ["datatype-language", "rdf:langString rdf:value :v .", significant],
  ["datatype-xml-literal", "rdf:XMLLiteral rdf:value :v .", significant],
  ["datatype-literal", "rdfs:Literal rdf:value :v .", significant],
  ["residual-thing", ":s rdf:value owl:Thing .", ordinary],
  ["residual-range", ":s rdf:value :v; rdfs:range :C .", ordinary],
  ["residual-type", ":s a owl:Class; rdf:value xsd:string .", significant],
  ["residual-individual", ":s rdf:value :v; a :C .", significant],
  ["residual-marker", ":s rdf:value :v; a rdf:Property .", significant],
  ["restriction-marker", ":s a owl:Restriction; rdf:value :v .", ordinary],
  [
    "restriction-class",
    ":s a owl:Restriction, owl:Class; rdf:value :v .",
    significant,
  ],
  [
    "restriction-used",
    ":s a owl:Restriction; rdf:value :v . :s rdfs:subClassOf :C .",
    significant,
  ],
  ["subclass-target", ":A rdfs:subClassOf :B . :B rdf:value :v .", significant],
  ["subclass-source", ":A rdf:value :v . :A rdfs:subClassOf :B .", significant],
  [
    "chain-member",
    ":z owl:propertyChainAxiom (:p :q) . :p rdf:value :v .",
    significant,
  ],
  [
    "chain-head",
    ":z owl:propertyChainAxiom (:p :q) . :z rdf:value :v .",
    significant,
  ],
  [
    "logical-domain",
    ":p a owl:ObjectProperty; rdfs:domain :B . :B rdf:value :v .",
    significant,
  ],
  ["same-individual", ":a owl:sameAs :b . :b rdf:value :v .", significant],
  [
    "asserted-individual",
    ":p a owl:ObjectProperty . :a :p :b . :b rdf:value :v .",
    significant,
  ],
  ["range-target", ":p rdfs:range :B . :B rdf:value :v .", ordinary],
  ["unrelated-class", ":A rdfs:subClassOf :B . :C rdf:value :v .", ordinary],
  ["residual-xml", xml(node("s", resource("rdf:value", string))), ordinary],
  ["annotation-mixed", '_:x :p "a" . :z :p "b" .', [pAnnotation], 2],
  ["annotation-reverse", ':z :p "b" . _:x :p "a" .', [pAnnotation], 2],
  ["annotation-other-order", ':f :p "b" . _:x :p "a" .', [pAnnotation], 2],
  [
    "annotation-independent",
    '_:x :p "a" . :z :other "b" .',
    (row) => [{ ...pAnnotation, iri: iri("other") }, ...anonymous(row)],
    2,
  ],
  [
    "annotation-eligible",
    '_:x :p "a" . :z a owl:Class; :p :b .',
    [pAnnotation],
    2,
  ],
  ["annotation-ineligible", '_:x :p "a" . :z :p :b .', anonymous, 2],
  ["annotation-two", '_:x :p "a","b" .', anonymous, 2],
  [
    "annotation-xml",
    xml(
      '<rdf:Description rdf:nodeID="x"><r:p>a</r:p></rdf:Description>' +
        node("z", "<r:p>b</r:p>"),
    ),
    [pAnnotation],
    2,
  ],
])("document diagnostics %s", async (id, body, expected, control = null) => {
  await observeRecovery(
    body,
    (row) => {
      if (typeof control === "function") control(row);
      if (typeof control === "number")
        expect(
          row.axioms.filter((a) => a[0] === "OWLAnnotationAssertionAxiom"),
        ).toHaveLength(row.annotations ? control : 0);
      if (typeof expected === "string") {
        expect(row.unparsed).toHaveLength(1);
        expect(row.unparsed[0].predicate.value).toBe(rdf + "value");
        expect(row.diagnostics).toMatchObject(
          row.quiet
            ? []
            : [{ code: expected, severity: "warning", quad: row.unparsed[0] }],
        );
      } else {
        expect(row.unparsed).toEqual([]);
        expect(row.diagnostics).toEqual(
          row.quiet
            ? []
            : typeof expected === "function"
              ? expected(row)
              : expected,
        );
      }
    },
    id.endsWith("-xml") ? "rdfxml" : "turtle",
  );
});

const swrl =
  "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable . ";
const scoped = (expression, owner = "_:r") =>
  `${owner} a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate ${expression}; swrl:argument1 :v]). `;
const restriction = (field) =>
  `[a owl:Restriction; owl:onProperty :p; ${field}]`;
const valueUse = scoped(restriction('owl:hasValue "x"'));
const complement = "[a owl:Class; owl:complementOf :C]";
const someClass = restriction("owl:someValuesFrom :C");
const self = restriction("owl:hasSelf true");
const propertyAssertions = ':x :p "value" . :p :note :a .';
const classNote = ":C :note :a .";
const literalWarning = {
  code: "RDF_OWL_FULL_OBJECT_PROPERTY_LITERAL",
  message:
    "An object property was asserted with a literal object and was recovered as an annotation",
  object: "value",
  predicate: iri("p"),
  severity: "warning",
  subject: iri("x"),
};

const merged = {
  code: "RDF_DATASET_GRAPHS_MERGED",
  message: "RDF graph membership was removed by the merge policy",
  severity: "warning",
  sourceGraphCount: 1,
};
const named = (value) => ({ termType: "NamedNode", value });
const residual = {
  subject: named(iri("p")),
  predicate: named(rdf + "value"),
  object: named(iri("v")),
};
const declinedFunctional = {
  subject: named(iri("p")),
  predicate: named(rdf + "type"),
  object: named(owl + "FunctionalProperty"),
};
const significantWarning = (triple) => ({
  code: significant,
  message: "An RDF statement could not be reconstructed and was ignored",
  severity: "warning",
  graph: "",
  object: triple.object.value,
  predicate: triple.predicate.value,
  quad: { ...triple, graph: { termType: "DefaultGraph", value: "" } },
  subject: triple.subject.value,
});
const residualWarning = significantWarning(residual);
const annotationReuse = { ...reuse, existingCategories: ["annotation"] };
const annotationToData = { ...annotationReuse, requestedCategory: "data" };
const dataExistential =
  ":s owl:onProperty :p; owl:someValuesFrom xsd:string . ";
const dataEquivalence =
  ":p owl:equivalentProperty :z . :z a owl:DatatypeProperty .";
const labelLink = ":p rdfs:subPropertyOf rdfs:label . ";
const selfOperand = "[owl:onProperty :p; owl:hasSelf true]";
const someOperand = "[owl:onProperty :p; owl:someValuesFrom xsd:string]";
const valueOperand = '[owl:onProperty :p; owl:hasValue "f"]';
const xReuse = { ...reuse, iri: iri("x") };
const cLiteral = { ...literalWarning, subject: iri("C"), object: "v" };
const scopedSelf = swrl + scoped(selfOperand);
const lateObject =
  ':s a owl:AnnotationProperty . :p rdfs:subPropertyOf :s . :C :p "v" . :s a owl:ObjectProperty .';
const valueSubclass =
  ':X rdfs:subClassOf [ owl:onProperty :p; owl:hasValue "f" ] . ';
const valueAndSelf =
  valueSubclass +
  ":X rdfs:subClassOf [ owl:onProperty :p; owl:hasSelf true ] . ";
const objectRange = ":p rdfs:range owl:Thing .";
const rangeLiteral = objectRange + ' :C :p "v" .';
const scopedValue = swrl + scoped(valueOperand, "_:x");
const rangeProbe = { ...residual, object: named(owl + "Thing") };

// The released default manager normalizes surviving annotation uses after
// dispatch. The no-repair observer retains their original annotation kinds.
const rangeUse =
  ':p rdfs:subPropertyOf rdfs:label; rdfs:range xsd:string . :x :p "val" .';
const dataRole = ":p a owl:DatatypeProperty . ";
const dataUse = dataRole + rangeUse;
const noteOn = (id, source, property, target) =>
  ` _:${id} a owl:Axiom; owl:annotatedSource ${source}; owl:annotatedProperty ${property}; owl:annotatedTarget ${target}; rdfs:comment "${id}" .`;
const declarationNote = (id) =>
  noteOn(id, ":p", "rdf:type", "owl:DatatypeProperty");
const normalIRI = (value) => ["IRI", value];
const normalEntity = (kind, value = iri("p")) => [
  "OWL" + kind,
  normalIRI(value),
];
const normalText = (text) => [
  "OWLLiteral",
  text,
  "",
  normalEntity("Datatype", string),
];
const comment = (id) => [
  [
    "OWLAnnotation",
    normalEntity("AnnotationProperty", rdfs + "comment"),
    normalText(id),
    [],
  ],
];
const roleDeclaration = (kind, notes = []) => [
  "OWLDeclarationAxiom",
  normalEntity(kind + "Property"),
  notes,
];
const annotationLink = [
  "OWLSubAnnotationPropertyOfAxiom",
  normalEntity("AnnotationProperty"),
  normalEntity("AnnotationProperty", rdfs + "label"),
  [],
];
const originalRange = [
  "OWLAnnotationPropertyRangeAxiom",
  normalEntity("AnnotationProperty"),
  normalIRI(string),
  [],
];
const originalAssertion = [
  "OWLAnnotationAssertionAxiom",
  normalEntity("AnnotationProperty"),
  normalIRI(iri("x")),
  normalText("val"),
  [],
];
const normalizedRange = (kind, notes = []) => [
  "OWL" + kind + "PropertyRangeAxiom",
  normalEntity(kind + "Property"),
  normalEntity(kind === "Data" ? "Datatype" : "Class", string),
  notes,
];
const normalizedAssertion = (notes = [], property = iri("p")) => [
  "OWLDataPropertyAssertionAxiom",
  normalEntity("DataProperty", property),
  normalEntity("NamedIndividual", iri("x")),
  normalText("val"),
  notes,
];

test.each([
  [
    "data",
    dataUse,
    [roleDeclaration("Data")],
    [annotationLink, normalizedRange("Data"), normalizedAssertion()],
  ],
  [
    "object",
    ":p a owl:ObjectProperty . " + rangeUse,
    [roleDeclaration("Object")],
    [annotationLink, normalizedRange("Object"), originalAssertion],
  ],
  [
    "dual",
    ":p a owl:DatatypeProperty, owl:AnnotationProperty . " + rangeUse,
    [roleDeclaration("Data"), roleDeclaration("Annotation")],
    [annotationLink, originalRange, originalAssertion],
  ],
  [
    "undeclared",
    rangeUse,
    [],
    [annotationLink, originalRange, originalAssertion],
  ],
  [
    "implicit data",
    rangeUse + " :r owl:onProperty :p; owl:someValuesFrom xsd:string .",
    [],
    [annotationLink, originalRange, originalAssertion],
  ],
  [
    "one labelled declaration",
    dataUse + declarationNote("one"),
    [roleDeclaration("Data", comment("one"))],
    [annotationLink, normalizedRange("Data"), normalizedAssertion()],
  ],
  [
    "two surviving declarations",
    dataUse + declarationNote("one") + declarationNote("two"),
    [
      roleDeclaration("Data", comment("one")),
      roleDeclaration("Data", comment("two")),
    ],
    [annotationLink, originalRange, originalAssertion],
  ],
  [
    "reified range and assertion",
    dataUse +
      noteOn("first", ":p", "rdfs:range", "xsd:string") +
      noteOn("second", ":x", ":p", '"val"'),
    [roleDeclaration("Data")],
    [
      annotationLink,
      normalizedRange("Data", comment("first")),
      normalizedAssertion(comment("second")),
    ],
  ],
  [
    "reserved predicate in chron1",
    ':root a owl:Ontology . rdfs:label rdfs:subPropertyOf rdf:type . rdf:type a owl:DatatypeProperty . :x a "val" .',
    [
      ["OWLDeclarationAxiom", normalEntity("DataProperty", rdf + "type"), []],
      [
        "OWLSubDataPropertyOfAxiom",
        normalEntity("DataProperty", rdfs + "label"),
        normalEntity("DataProperty", rdf + "type"),
        [],
      ],
    ],
    [normalizedAssertion([], rdf + "type")],
  ],
])(
  "final property normalization respects %s",
  async (_, body, always, enabled) => {
    await observeRecovery(body, ({ annotations, axioms, unparsed }) => {
      const expected = annotations ? [...always, ...enabled] : always;
      expect(axioms).toHaveLength(expected.length);
      expect(axioms).toEqual(expect.arrayContaining(expected));
      expect(unparsed).toEqual([]);
    });
  },
);
test("final property normalization coalesces a typed duplicate only after admission", async () => {
  const { IRI, OWLDataFactory } = await import("../../index.js");
  const { JavaRdfAxiomAdmission } = await import("./javaRdfAxiomAdmission.js");
  const { OntologyBuildBuffer } =
    await import("../model/ontologyBuildBuffer.js");
  const { StructuralAxiomSet } = await import("../model/axiomSemantics.js");
  const df = new OWLDataFactory({ behaviorProfileId: "java-owlapi-5.5.1" });
  const name = IRI.create(iri("p")),
    subject = IRI.create(iri("x"));
  const dp = df.getOWLDataProperty(name),
    literal = df.getOWLLiteral("val");
  const declaration = df.getOWLDeclarationAxiom(dp);
  const typed = df.getOWLDataPropertyAssertionAxiom(
    dp,
    df.getOWLNamedIndividual(subject),
    literal,
  );
  const annotation = df.getOWLAnnotationAssertionAxiom(
    df.getOWLAnnotationProperty(name),
    subject,
    literal,
  );
  const execution = {
    cooperate() {},
    cooperateBatch() {},
    afterFactoryCall: (value) => value,
  };
  for (const Sink of [OntologyBuildBuffer, StructuralAxiomSet]) {
    const make = (limit) =>
      Sink === OntologyBuildBuffer ? new Sink(limit) : new Sink();
    const sink = make(3);
    const admitted = new JavaRdfAxiomAdmission(sink, 3, true, execution);
    const limited = new JavaRdfAxiomAdmission(make(2), 2, true, execution);
    for (const value of [declaration, typed]) {
      admitted.add(value);
      limited.add(value);
    }
    expect(() => limited.add(annotation)).toThrow(
      expect.objectContaining({ resource: "maxAxioms", limit: 2 }),
    );
    admitted.add(annotation);
    expect(sink.size).toBe(3);
    await admitted.repairPropertyUses(df);
    expect([...sink]).toEqual([declaration, typed]);
    expect([...sink][1]).toBe(typed);
    expect(admitted.additions).toBe(3);
  }
});

test("final property normalization requires local evidence and preserves callback failures before transfer", async () => {
  await candidate(async () => {
    const {
      IRI,
      OWLDataFactory,
      OWLManager,
      OWLOntologyLoaderConfiguration,
      StringDocumentSource,
    } = await import("../../index.js");
    const { OntologyState } = await import("../model/ontologyState.js");
    const { createTurtleSyntaxAdapter } =
      await import("../parsing/rdf/n3SyntaxAdapter.js");
    const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
    const java = { behaviorProfileId: "java-owlapi-5.5.1" };
    const input = (body) =>
      new StringDocumentSource(prefixes + body, { format: "turtle" });
    for (const managerEntry of [true, false]) {
      const read = async (
        dataFactory,
        body,
        options = {},
        external = false,
      ) => {
        const declaration = dataFactory.getOWLDataProperty(
          IRI.create(iri("p")),
        );
        if (managerEntry) {
          const manager = OWLManager.createOWLOntologyManager({
            ...java,
            dataFactory,
          });
          if (external) {
            const imported = manager.createOntology(
              dataFactory.getOWLOntologyID(IRI.create(iri("leaf"))),
            );
            manager.addAxiom(
              imported,
              dataFactory.getOWLDeclarationAxiom(declaration),
            );
            body = ":root a owl:Ontology; owl:imports :leaf . " + body;
          }
          return manager.loadOntologyFromOntologyDocument(input(body), {
            parsingMode: "compatible",
            ...options,
          });
        }
        const configuration = new OWLOntologyLoaderConfiguration({
          ...java,
          parsingMode: "compatible",
          ...options,
        });
        const { dataset } = await createTurtleSyntaxAdapter().parse(
          input(body),
          configuration,
        );
        try {
          const reader = new RdfToOwlTranslator({ dataFactory });
          const { ontology } = await reader.translate(dataset, {
            configuration,
            declarationEntities: external ? [declaration] : [],
          });
          return ontology;
        } finally {
          dataset.release();
        }
      };
      const external = await read(new OWLDataFactory(java), rangeUse, {}, true);
      const values = [...external.getAxioms()].map((a) =>
        a.toStructuralTuple(),
      );
      expect(values).toHaveLength(3);
      expect(values).toEqual(
        expect.arrayContaining([
          annotationLink,
          originalRange,
          originalAssertion,
        ]),
      );
      expect(
        (
          await read(new OWLDataFactory(java), dataUse, { maxAxioms: 4 })
        ).getAxiomCount(),
      ).toBe(4);
      await expect(
        read(new OWLDataFactory(java), dataUse, { maxAxioms: 3 }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: 3,
      });
      for (const abort of [false, true]) {
        const reason = new Error("stop final property normalization");
        const controller = new AbortController();
        const seen = [];
        const proto = Object.getPrototypeOf(
          new OntologyState().createMutationDraft(),
        );
        const batch = jest.spyOn(proto, "stageBuiltAxioms");
        const individual = jest.spyOn(proto, "stageAxiomAddition");
        const factory = new OWLDataFactory(java);
        const original = factory.getOWLDataPropertyAssertionAxiom;
        factory.getOWLDataPropertyAssertionAxiom = function (...args) {
          seen.push(args[0].iri.value);
          if (!abort) throw reason;
          const value = original.apply(this, args);
          controller.abort(reason);
          return value;
        };
        try {
          await expect(
            read(factory, dataUse, { signal: controller.signal }),
          ).rejects.toBe(reason);
          expect(seen).toEqual([iri("p")]);
          expect(batch).not.toHaveBeenCalled();
          expect(individual).not.toHaveBeenCalled();
        } finally {
          batch.mockRestore();
          individual.mockRestore();
        }
      }
    }
  });
});

const laterLiteral = {
  ...literalWarning,
  object: "foo",
  predicate: iri("x"),
  subject: iri("z"),
};

// These pairs agree on complete axioms and residuals with the public reader.
// Pin the private warning contract separately, including suppressed uses.
test.each([
  [
    ":C rdfs:subPropertyOf :s; :p :v . :p rdfs:subPropertyOf :s . :s a owl:DatatypeProperty .",
    [],
  ],
  [
    ":p rdfs:subPropertyOf :s . :s rdfs:subPropertyOf :t . :t a owl:AnnotationProperty . :p rdf:value :v .",
    [residualWarning],
    [residual],
  ],
  [
    ":s a owl:AnnotationProperty . :p rdfs:subPropertyOf :s . :t owl:inverseOf :p .",
    [annotationReuse],
  ],
  [
    ":s a owl:ObjectProperty . :t a owl:DatatypeProperty . :p rdfs:subPropertyOf :s, :t . :p a owl:ReflexiveProperty .",
    [],
  ],
  [
    ":p a owl:DatatypeProperty . :X rdfs:subClassOf [ owl:onProperty :p; owl:hasSelf true ] .",
    [reuse],
  ],
  [
    ':C :p "v" . :p rdfs:subPropertyOf :s, :t . :s a owl:DatatypeProperty . :t a owl:ObjectProperty .',
    [pAnnotation],
  ],
  [
    ':s a owl:DatatypeProperty . :p rdfs:subPropertyOf :s . :p a owl:ReflexiveProperty . :x a owl:ObjectProperty . :z :x "foo" .',
    [reuse, laterLiteral],
  ],
  [
    ":C rdfs:subPropertyOf :s; :p :v . :s a owl:DatatypeProperty .",
    [pAnnotation],
  ],
  [
    ':C :p "v" . :p rdfs:subPropertyOf :t . :t a owl:ObjectProperty .',
    [cLiteral],
  ],
  [
    ":t a owl:AnnotationProperty . :s rdfs:subPropertyOf :t . :p rdfs:subPropertyOf :s . :p rdf:value :v .",
    [residualWarning],
    [residual],
  ],
  [':s rdfs:domain :A . :p rdfs:subPropertyOf :s . :C :p "v" .', [pAnnotation]],
  // The competing logical link is local to p. It cannot unground q.
  ...[":a, :t", ":t, :a", ":a"].map((targets) => [
    `:C :p "v" . :p rdfs:subPropertyOf ${targets} . :a a owl:AnnotationProperty . :t a owl:ObjectProperty . :q rdfs:subPropertyOf :a . :C :q "unrelated" .`,
    targets === ":a" ? [] : [pAnnotation],
  ]),
  [
    ":x a owl:DatatypeProperty, owl:ReflexiveProperty . :s a owl:DatatypeProperty . :p rdfs:subPropertyOf :s . :p a owl:ReflexiveProperty .",
    [xReuse, reuse],
  ],
  [
    ":s a owl:DatatypeProperty . :p rdfs:subPropertyOf :s . :p a owl:ReflexiveProperty . :x a owl:DatatypeProperty, owl:ReflexiveProperty .",
    [reuse, xReuse],
  ],
  [
    ":p a owl:DatatypeProperty, owl:ObjectProperty, owl:InverseFunctionalProperty; rdfs:range rdfs:Literal .",
    [punning("data"), reuse],
  ],
  ...[
    ["DatatypeProperty", [reuse]],
    ["AnnotationProperty", [annotationReuse]],
    ["ObjectProperty", []],
  ].map(([type, warnings]) => [
    `:s a owl:${type} . :p rdfs:subPropertyOf :s . :X rdfs:subClassOf [ owl:onProperty :p; owl:hasSelf true ] .`,
    warnings,
  ]),
  [
    ':p a owl:ObjectProperty . :s a owl:AnnotationProperty . :p rdfs:subPropertyOf :s . :C :p "v" .',
    [cLiteral],
  ],
  [
    ':p rdfs:subPropertyOf :s . :p a owl:ObjectProperty . :s a owl:AnnotationProperty . :C :p "v" .',
    [cLiteral],
  ],
  [
    ':p a owl:ObjectProperty, owl:AnnotationProperty . :C :p "v" .',
    [{ ...precedence, iri: iri("p") }],
  ],
  [labelLink + dataExistential + dataEquivalence, [annotationToData]],
  [
    labelLink +
      dataExistential +
      ":z owl:equivalentProperty :p . :z a owl:DatatypeProperty .",
    [annotationToData],
  ],
  [":p rdfs:subPropertyOf :a . " + dataExistential + dataEquivalence, []],
  [
    labelLink +
      ":d a owl:DatatypeProperty . :p rdfs:subPropertyOf :d . " +
      dataExistential +
      dataEquivalence,
    [],
  ],
  [`:X rdfs:subClassOf ${valueOperand}, ${selfOperand} .`, [reuse]],
  ...[
    scopedSelf + lateObject,
    scopedSelf +
      ':s a owl:AnnotationProperty,owl:ObjectProperty . :p rdfs:subPropertyOf :s . :C :p "v" .',
    lateObject,
  ].map((body) => [body, [{ ...precedence, iri: iri("s") }, cLiteral]]),
  ...[
    scopedValue,
    swrl + scoped("[owl:onProperty :p; owl:allValuesFrom xsd:string]", "_:x"),
    "",
  ].map((rule) => [rule + rangeLiteral, [cLiteral]]),
  [
    ":p a owl:DatatypeProperty . " + scopedValue + rangeLiteral,
    [{ ...classRange, range: owl + "Thing" }],
  ],
  [scopedValue + objectRange + " :C a owl:Class; :p :v .", []],
  [valueAndSelf + objectRange, []],
  [valueAndSelf, [reuse]],
  [
    valueAndSelf + ":p rdf:value owl:Thing .",
    [reuse, significantWarning(rangeProbe)],
    [rangeProbe],
  ],
  [
    valueAndSelf +
      ":p a owl:ReflexiveProperty . :p owl:inverseOf :i . " +
      objectRange,
    [],
  ],
  [
    `:p a rdf:Property, owl:ReflexiveProperty; rdfs:range owl:Thing; owl:inverseOf :i . :X rdfs:subClassOf ${selfOperand}, ${valueOperand} .`,
    [propertyRecovery("object")],
  ],
  // The private range visit precedes the accepted self use.
  [
    ":p a owl:DatatypeProperty . " + valueAndSelf + objectRange,
    [{ ...classRange, range: owl + "Thing" }, reuse],
  ],
  [
    `:C :p "v" . :X rdfs:subClassOf ${selfOperand} .`,
    [pAnnotation, annotationReuse],
  ],
  [
    `:X rdfs:subClassOf ${selfOperand} . :C :p "v" .`,
    [pAnnotation, annotationReuse],
  ],
  [`:X rdfs:subClassOf ${selfOperand} .`, []],
  [`:X rdfs:subClassOf ${someOperand}, ${selfOperand} .`, []],
  [`:X rdfs:subClassOf ${valueOperand} . :p :note :a .`, []],
  [
    `:C a owl:Class; :p :v . :X rdfs:subClassOf ${someOperand}, ${valueOperand} .`,
    [],
  ],
  [`:C a owl:Class; :p :v . :X rdfs:subClassOf ${someOperand} .`, []],
  [
    ":p a owl:AnnotationProperty . :s a owl:ObjectProperty . :p rdfs:subPropertyOf :s . :p a owl:FunctionalProperty .",
    [annotationReuse],
  ],
  [
    pair + ", owl:FunctionalProperty . :q a owl:ObjectProperty .",
    [{ ...qData, evidence: "precedence" }],
  ],
  [
    ":p a owl:AnnotationProperty . :p a owl:FunctionalProperty .",
    [significantWarning(declinedFunctional)],
    [declinedFunctional],
  ],
  ...[":s, :t", ":t, :s", ":s"].map((targets) => [
    `:p rdfs:range owl:Thing . :p rdfs:subPropertyOf ${targets} . :s a owl:DatatypeProperty . :t a owl:AnnotationProperty .`,
    targets === ":s" ? [{ ...classRange, range: owl + "Thing" }] : [],
  ]),
])(
  "diagnostic projection preserves accepted axioms and warning order for %s",
  async (body, warnings, unparsed = []) => {
    const { observeDirect: publicRead } =
      await import("../../util/owlapi-reference/java-traversal-direct.mjs");
    const entries = traversalInventory([
      { id: "group-projection", text: prefixes + body, format: "turtle" },
    ]).filter((e) => e.request.format === "turtle" && e.mode !== "default");
    const controls = new Map();
    for (const entry of entries) {
      const annotations = entry.request.loadAnnotationAxioms;
      if (controls.has(annotations)) continue;
      const row = await publicRead(entry);
      expect(row.failure).toBeNull();
      expect(row.unparsed).toEqual(unparsed);
      controls.set(annotations, row.axioms);
    }
    await candidate(async () => {
      const { observeDirect } =
        await import("../../util/owlapi-reference/java-traversal-direct.mjs");
      const { loadManagerControl } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      for (const entry of entries) {
        const expected = controls.get(entry.request.loadAnnotationAxioms);
        for (const read of [observeDirect, loadManagerControl]) {
          const row = await read(entry);
          expect(row.failure).toBeNull();
          expect(row.axioms).toHaveLength(expected.length);
          expect(row.axioms).toEqual(expect.arrayContaining(expected));
          expect(row.unparsed).toEqual(unparsed);
          expect(row.diagnostics).toEqual(
            entry.mode.startsWith("quiet") ? [merged] : [merged, ...warnings],
          );
        }
      }
    });
  },
);

// The inactive public reader suppresses equal operands. Released Java 5.5.1
// retains the singleton, so compare this use directly to its native model.
test("singleton hasSelf equivalence admits one logical use at the two-axiom boundary", async () => {
  const text =
    prefixes +
    ":p a owl:DatatypeProperty . _:i a owl:Restriction; owl:onProperty :p; owl:hasSelf true . _:i owl:equivalentClass _:i .";
  const entries = traversalInventory([
    { id: "group-singleton-self", text, format: "turtle" },
  ]).filter(
    ({ request, mode }) => request.format === "turtle" && mode !== "default",
  );
  expect(entries).toHaveLength(8);
  const property = ["IRI", iri("p")];
  const expected = [
    ["OWLDeclarationAxiom", ["OWLDataProperty", property], []],
    [
      "OWLEquivalentClassesAxiom",
      [["OWLObjectHasSelf", ["OWLObjectProperty", property]]],
      [],
    ],
  ];
  await candidate(async () => {
    const { OWLDataFactory, OWLOntologyLoaderConfiguration, OWLManager } =
      await import("../../index.js");
    const { traversalSource } =
      await import("../../util/owlapi-reference/java-traversal-observation.mjs");
    const { createTurtleSyntaxAdapter } =
      await import("../parsing/rdf/n3SyntaxAdapter.js");
    const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
    const java = { behaviorProfileId: "java-owlapi-5.5.1" };
    for (const { request, transport, mode } of entries) {
      const collectWarnings = !mode.startsWith("quiet");
      for (const managed of [false, true]) {
        async function read(maxAxioms) {
          const input = traversalSource(request, transport, [7], []);
          const options = {
            parsingMode: "compatible",
            collectWarnings,
            loadAnnotationAxioms: request.loadAnnotationAxioms,
            maxAxioms,
          };
          if (managed) {
            const manager = OWLManager.createOWLOntologyManager(java);
            const { ontology, documents } =
              await manager.loadOntologyGraphFromOntologyDocument(
                input,
                options,
              );
            return {
              ontology,
              diagnostics: documents[0].context.diagnostics,
              metadata: manager
                .getOntologyFormat(ontology)
                .getOntologyLoaderMetaData(),
            };
          }
          const configuration = new OWLOntologyLoaderConfiguration({
            ...java,
            ...options,
          });
          const { dataset, baseIRI } = await createTurtleSyntaxAdapter().parse(
            input,
            configuration,
          );
          try {
            const reader = new RdfToOwlTranslator({
              dataFactory: new OWLDataFactory(java),
            });
            const { ontology, context } = await reader.translate(dataset, {
              configuration,
              documentIRI: request.documentIRI,
              baseIRI,
            });
            return {
              ontology,
              diagnostics: context.diagnostics,
              metadata: context.loaderMetaData,
            };
          } finally {
            dataset.release();
          }
        }
        const { ontology, diagnostics, metadata } = await read(2);
        const axioms = [...ontology.getAxioms()].map((a) =>
          a.toStructuralTuple(),
        );
        expect(axioms).toHaveLength(2);
        expect(axioms).toEqual(expect.arrayContaining(expected));
        expect(metadata.getUnparsedTriples()).toEqual([]);
        expect(diagnostics).toEqual(
          collectWarnings ? [merged, reuse] : [merged],
        );
        await expect(read(1)).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAxioms",
          limit: 1,
        });
      }
    }
  });
});

test.each([
  [scoped(self) + propertyAssertions, [annotationRecovery, literalWarning]],
  [
    propertyAssertions + " " + scoped(self),
    [annotationRecovery, literalWarning],
  ],
  [
    scoped(self) + ':x :p "a", "b" .',
    ["a", "b"].map((object) => ({ ...literalWarning, object })),
  ],
  [scoped(self) + ":x a owl:Class; :p :y .", []],
  [scoped(self, ":r") + propertyAssertions, [pAnnotation]],
  [valueUse + propertyAssertions, [annotationRecovery]],
  [
    scoped(restriction("owl:someValuesFrom xsd:string")) + propertyAssertions,
    [],
  ],
  [scoped(complement) + classNote, [annotationRecovery]],
  [scoped(someClass) + classNote, [annotationRecovery]],
  [scoped(":C") + classNote, []],
  [scoped(restriction("owl:hasValue :C")) + classNote, []],
  [":x rdfs:subClassOf :C . " + classNote, []],
])(
  "annotation warnings use consumed rule roles for %s",
  async (body, expected) => {
    await observeRecovery(
      swrl + body,
      ({ axioms, diagnostics, quiet, unparsed, annotations }) => {
        expect(diagnostics).toEqual(quiet ? [] : expected);
        expect(unparsed).toEqual([]);
        if (expected.includes(literalWarning)) {
          expect(axioms.map((a) => a[0]).sort()).toEqual(
            annotations
              ? [
                  "OWLAnnotationAssertionAxiom",
                  "OWLAnnotationAssertionAxiom",
                  "SWRLRule",
                ]
              : ["SWRLRule"],
          );
        }
      },
    );
  },
);
const dataComplement = restriction(
  "owl:allValuesFrom [a rdfs:Datatype; owl:datatypeComplementOf :D]",
);

test.each([
  [scoped(complement), ["C"]],
  [scoped(":C"), []],
  [scoped(complement) + ":v a :T .", ["v", "C"]],
  ["", ["v"]],
  [scoped(someClass), ["p", "C"]],
  [scoped(someClass, ":r"), []],
  [valueUse, ["p"]],
  // The streamed existential can select data from its datatype filler
  // alone. Unlike a literal hasValue, it supplies no independent p use.
  [
    ":D a rdfs:Datatype . " + scoped(restriction("owl:someValuesFrom :D")),
    ["D"],
  ],
  [scoped(restriction("owl:hasValue :i")), ["p", "i"]],
  [":p a owl:DatatypeProperty . " + scoped(dataComplement), ["p", "D"]],
  [":p a owl:DatatypeProperty . " + scoped(dataComplement, ":r"), ["p"]],
  [
    ":p a owl:DatatypeProperty . " +
      scoped(restriction("owl:someValuesFrom :D")),
    ["p", "D"],
  ],
  [
    ":p a owl:DatatypeProperty . " +
      scoped(restriction("owl:someValuesFrom :D"), ":r"),
    ["p"],
  ],
])(
  "only accepted scoped operands affect residuals for %s",
  async (body, names) => {
    const subjects = ["v", "C", "D", "p", "i"];
    const values = subjects.map((s) => `:${s} rdf:value :x .`).join(" ");
    await observeRecovery(
      swrl + values + " " + body,
      ({ diagnostics, quiet, unparsed }) => {
        const valuesOnly = (q) => q.predicate.value === rdf + "value";
        const residuals = unparsed.filter(valuesOnly);
        expect(residuals.map((q) => q.subject.value).sort()).toEqual(
          subjects.map(iri).sort(),
        );
        const significantIris = names.map(iri);
        expect(diagnostics).toMatchObject(
          quiet
            ? []
            : unparsed.map((quad) => ({
                code:
                  quad.predicate.value === owl + "datatypeComplementOf" ||
                  significantIris.includes(quad.subject.value)
                    ? significant
                    : ordinary,
                quad,
              })),
        );
      },
    );
  },
);

const inverseTarget = ":q owl:inverseOf :p . ";
const someString = scoped(
  restriction("owl:someValuesFrom xsd:string"),
  "_:existential",
);
const reflexive = ":p a owl:ReflexiveProperty . ";
test.each([
  [reflexive + someString, []],
  [inverseTarget + someString, []],
  [link + someString, []],
  [reflexive + inverseTarget + someString, []],
  [reflexive + inverseTarget + someString + valueUse, [reuse, reuse]],
  [reflexive + inverseTarget + valueUse + someString, [reuse, reuse]],
  [inverseTarget + ":p a owl:DatatypeProperty . " + someString, [reuse]],
])(
  "only independent scoped data uses explain conflicts in %s",
  async (body, expected) => {
    await observeRecovery(swrl + body, (row) => {
      expect(row.unparsed).toEqual([]);
      expect(
        row.axioms.some(
          (a) =>
            a[0] === "SWRLRule" && a[1][0][1][0] === "OWLDataSomeValuesFrom",
        ),
      ).toBe(true);
      if (body.includes("owl:inverseOf")) inverse(row);
      expect(row.diagnostics).toEqual(row.quiet ? [] : expected);
    });
  },
);

test.each([
  [someString, significant],
  [scoped(restriction("owl:someValuesFrom xsd:string"), ":r"), ordinary],
])(
  "only a consuming rule supplies a datatype operand for %s",
  async (body, code) => {
    await observeRecovery(
      swrl + "xsd:string rdf:value :v . " + body,
      ({ diagnostics, quiet, unparsed }) => {
        expect(unparsed).toHaveLength(1);
        expect(diagnostics).toMatchObject(
          quiet ? [] : [{ code, quad: unparsed[0] }],
        );
      },
    );
  },
);

test.each([
  [inverseTarget + valueUse, [reuse]],
  [link + valueUse, [reuse]],
  [valueUse + inverseTarget, [reuse]],
  [inverseTarget + inverseTarget + valueUse, [reuse]],
  [
    inverseTarget +
      valueUse +
      scoped(restriction('owl:hasValue "y"'), "_:second"),
    [reuse],
  ],
  [inverseTarget + ":p a owl:ReflexiveProperty . " + valueUse, [reuse, reuse]],
  [inverseTarget + ":p a owl:DatatypeProperty . " + valueUse, [reuse]],
  [inverseTarget + scoped(restriction('owl:hasValue "x"'), ":r"), []],
])(
  "scoped data evidence survives to accepted inverse uses for %s",
  async (body, expected) => {
    await observeRecovery(swrl + body, (row) => {
      inverse(row);
      expect(row.unparsed).toEqual([]);
      expect(row.diagnostics).toEqual(row.quiet ? [] : expected);
    });
  },
);

test.each([
  ["owl:ReflexiveProperty", [reuse]],
  ["owl:ReflexiveProperty, owl:DatatypeProperty", [reuse]],
  ["owl:ReflexiveProperty, owl:IrreflexiveProperty", [reuse, reuse]],
])(
  "repeated scoped data uses explain each characteristic once for %s",
  async (types, expected) => {
    const rule = (value) =>
      scoped(restriction(`owl:hasValue "${value}"`), `_:${value}`);
    await observeRecovery(
      `${swrl}:p a ${types} . ${rule("first")} ${rule("second")}`,
      ({ axioms, diagnostics, quiet, unparsed }) => {
        expect(unparsed).toEqual([]);
        expect(axioms.filter((a) => a[0] === "SWRLRule")).toHaveLength(2);
        expect(diagnostics).toEqual(quiet ? [] : expected);
      },
    );
  },
);

test("foreign blank range owners never borrow a same-spelled named category", async () => {
  await candidate(async () => {
    const { OWLDataFactory, OWLOntologyLoaderConfiguration } =
      await import("../../index.js");
    const { rdfDataFactory: df, rdfDatasetFactory } =
      await import("../rdfjs/environment.js");
    const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
    const java = { behaviorProfileId: "java-owlapi-5.5.1" };
    const dataFactory = new OWLDataFactory(java);
    const named = (value) => df.namedNode(value);
    for (const label of ["other", "urn:p"]) {
      const owner = df.blankNode(label);
      const dataset = rdfDatasetFactory.dataset([
        df.quad(
          named("urn:p"),
          named(rdf + "type"),
          named(owl + "DatatypeProperty"),
        ),
        df.quad(owner, named(owl + "inverseOf"), named("urn:q")),
        df.quad(
          owner,
          named("http://www.w3.org/2000/01/rdf-schema#range"),
          named("urn:C"),
        ),
      ]);
      const { ontology, context } = await new RdfToOwlTranslator({
        dataFactory,
      }).translate(dataset, {
        configuration: new OWLOntologyLoaderConfiguration({
          ...java,
          parsingMode: "compatible",
        }),
        documentIRI: "urn:roles:document",
      });
      expect(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
      ).toEqual([
        ["OWLDeclarationAxiom", ["OWLDataProperty", ["IRI", "urn:p"]], []],
        [
          "OWLObjectPropertyRangeAxiom",
          ["OWLObjectInverseOf", ["OWLObjectProperty", ["IRI", "urn:q"]]],
          ["OWLClass", ["IRI", "urn:C"]],
          [],
        ],
      ]);
      expect(context.loaderMetaData.getUnparsedTriples()).toEqual([]);
      expect(context.diagnostics.map((d) => d.code)).toEqual([
        "RDF_DATASET_GRAPHS_MERGED",
      ]);
    }
  });
});
