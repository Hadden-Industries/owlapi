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
  [":C a owl:Class, rdfs:Class .", []],
  [":C a rdfs:Class, owl:Class .", []],
  [":C a rdfs:Class, rdfs:Datatype .", []],
  [":C a rdfs:Class, rdfs:Datatype; :note :a .", []],
  [":p a rdf:Property .", []],
  [":p a rdf:Property; :note :a .", [annotationRecovery]],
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

async function observeRecovery(body, check) {
  await candidate(async () => {
    const { observeDirect } =
      await import("../../util/owlapi-reference/java-traversal-direct.mjs");
    const { OWLManager, StringDocumentSource } = await import("../../index.js");
    const text = prefixes + body;
    // The grouped inventory includes both independent warning switches.
    const entries = traversalInventory([
      { id: "group-recovery", format: "turtle", text },
    ]);
    for (const entry of entries.filter(
      (e) =>
        e.request.format === "turtle" &&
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
            format: "turtle",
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
