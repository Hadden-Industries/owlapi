import {
  IRI,
  OWLManager,
  OWLObjectKind as K,
  StreamDocumentSource,
  StringDocumentSource,
} from "../index.js";

const java = "java-owlapi-5.5.1";
const owl = "http://www.w3.org/2002/07/owl#";
const type = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const prefixes = `@prefix : <urn:roles:> .
@prefix owl: <${owl}> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .`;
const declarations = [
  "owl:onProperty a owl:ObjectProperty .",
  "owl:someValuesFrom a owl:ObjectProperty .",
  ":i a owl:Class .",
  ":j a rdfs:Datatype .",
  ":p a owl:DatatypeProperty .",
];
const functional = ":q a owl:FunctionalProperty .";
const domain = ":q rdfs:domain :a .";
const group = [
  ...declarations,
  ":spa owl:onProperty :p; owl:someValuesFrom :a .",
  domain,
  ":sqt owl:onProperty :q,:t; owl:someValuesFrom :i .",
  ":sqa owl:onProperty :q; owl:someValuesFrom :a .",
  functional,
];
const named = (value) => ({ termType: "NamedNode", value });
const unparsed = {
  subject: named("urn:roles:q"),
  predicate: named(type),
  object: named(owl + "FunctionalProperty"),
};
const source = (lines, stream, documentIRI = "urn:roles:document") => {
  const text = [prefixes, ...lines].join("\n");
  const options = { format: "turtle", documentIRI };
  if (!stream) return new StringDocumentSource(text, options);
  return new StreamDocumentSource(function* () {
    const bytes = new TextEncoder().encode(text);
    for (let i = 0; i < bytes.length; i += 7) yield bytes.subarray(i, i + 7);
  }, options);
};

async function load(
  lines,
  { stream = false, profile = java, config, leaf } = {},
) {
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId: profile,
    ...(leaf && {
      documentLoader: {
        authorize(iri) {
          return iri.value === "urn:roles:leaf";
        },
        load(iri) {
          expect(iri.value).toBe("urn:roles:leaf");
          return source(
            [":leaf a owl:Ontology .", leaf],
            stream,
            "urn:roles:leaf",
          );
        },
      },
    }),
  });
  const result = await manager.loadOntologyGraphFromOntologyDocument(
    source(lines, stream),
    config,
  );
  const { ontology, documents } = result;
  const { context } = documents.find((d) => d.ontology === ontology);
  return {
    ontology,
    documents,
    metadata: context.format.getOntologyLoaderMetaData(),
    warnings: context.diagnostics,
    df: manager.getOWLDataFactory(),
  };
}

const keys = (axioms) => [...axioms].map((a) => a.structuralKey()).sort();
function expectedDeclarations(df) {
  return [
    df.getOWLObjectProperty(IRI.create(owl + "onProperty")),
    df.getOWLObjectProperty(IRI.create(owl + "someValuesFrom")),
    df.getOWLClass(IRI.create("urn:roles:i")),
    df.getOWLDatatype(IRI.create("urn:roles:j")),
    df.getOWLDataProperty(IRI.create("urn:roles:p")),
  ].map((e) => df.getOWLDeclarationAxiom(e));
}

// Released OWLAPI 5.5.1 OWLRDFConsumer stores resource restriction operands
// outside the assertion store. TripleHandlers dispatches domains separately
// from functional types. Check the returned axioms and the exact leftover RDF.
describe("Java-compatible RDF restriction operands and property typing", () => {
  it.each(
    [false, true].flatMap((extra) =>
      [false, true].flatMap((reverse) =>
        [false, true].flatMap((stream) =>
          [false, true].map((explicit) => ({
            extra,
            reverse,
            stream,
            explicit,
          })),
        ),
      ),
    ),
  )(
    "matches the JVM with additional use $extra, reversed $reverse, stream $stream, explicit compatible $explicit",
    async ({ extra, reverse, stream, explicit }) => {
      const rows = extra
        ? [...group, ":szi owl:onProperty :z; owl:someValuesFrom :i ."]
        : group;
      const { ontology, metadata, warnings, df } = await load(
        reverse ? rows.toReversed() : rows,
        {
          stream,
          config: explicit ? { parsingMode: "compatible" } : undefined,
        },
      );
      const q = df.getOWLAnnotationProperty(IRI.create("urn:roles:q"));
      expect(keys(ontology.getAxioms())).toEqual(
        keys([
          ...expectedDeclarations(df),
          df.getOWLAnnotationPropertyDomainAxiom(q, IRI.create("urn:roles:a")),
        ]),
      );
      expect(metadata.getUnparsedTriples()).toEqual([unparsed]);
      expect(metadata.getTripleCount()).toBe(extra ? 16 : 14);
      expect(
        warnings.filter((w) => w.code === "RDF_UNCONSUMED_OWL_TRIPLE"),
      ).toMatchObject([{ quad: unparsed }]);
    },
  );
  it("keeps the unresolved type even when warnings are disabled", async () => {
    const { metadata, warnings } = await load([functional], {
      config: { collectWarnings: false },
    });
    // The dataset merge policy reports its own diagnostic independently.
    expect(warnings.map(({ code }) => code)).toEqual([
      "RDF_DATASET_GRAPHS_MERGED",
    ]);
    expect(metadata.getUnparsedTriples()).toEqual([unparsed]);
  });
  it.each(["", " :q a owl:AnnotationProperty ."])(
    "keeps an annotation domain without inferring a logical role %s",
    async (decl) => {
      const { ontology, metadata } = await load([decl, domain, functional]);
      expect(
        ontology.getAxiomsByType(K.ANNOTATION_PROPERTY_DOMAIN_AXIOM).size,
      ).toBe(1);
      expect(metadata.getUnparsedTriples()).toEqual([unparsed]);
    },
  );
  it("keeps real assertions and consumes only resource restriction syntax", async () => {
    const { ontology, metadata } = await load([
      ...declarations,
      ":z a owl:ObjectProperty .",
      ":s a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :a; :z :a .",
      ":b owl:allValuesFrom :i; owl:onClass :i; owl:onDataRange :j .",
      ":i rdfs:subClassOf :s .",
    ]);
    expect(ontology.getAxiomCount()).toBe(8);
    expect([
      ...ontology.getAxiomsByType(K.OBJECT_PROPERTY_ASSERTION_AXIOM),
    ]).toMatchObject([{ property: { iri: { value: "urn:roles:z" } } }]);
    expect([...ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM)]).toMatchObject([
      { superClass: { iri: { value: "urn:roles:s" } } },
    ]);
    expect(metadata.getUnparsedTriples()).toEqual([]);
  });
  it("uses an object restriction without typing q outside the expression", async () => {
    const { ontology, metadata } = await load([
      ":i a owl:Class .",
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :i ] .",
      domain,
      functional,
    ]);
    expect(ontology.getAxiomCount()).toBe(3);
    expect(ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM).size).toBe(1);
    expect(
      ontology.getAxiomsByType(K.ANNOTATION_PROPERTY_DOMAIN_AXIOM).size,
    ).toBe(1);
    expect(metadata.getUnparsedTriples()).toEqual([unparsed]);
  });
  it.each([
    ["object declaration", ":q a owl:ObjectProperty .", false],
    ["data declaration", ":q a owl:DatatypeProperty .", true],
    ["class range", ":q rdfs:range :i . :i a owl:Class .", false],
    ["untyped range", ":q rdfs:range :i .", false],
    ["datatype range", ":q rdfs:range xsd:string .", true],
    ["chain member", ":h owl:propertyChainAxiom (:q :p) .", false],
    [
      "disjoint data list member",
      ":p a owl:DatatypeProperty . [] a owl:AllDisjointProperties; owl:members (:p :q) .",
      true,
    ],
    [
      "existential",
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom xsd:string ] .",
      true,
    ],
  ])(
    "recognizes %s even after the domain and functional type",
    async (_, supplier, data) => {
      const { ontology, metadata } = await load([domain, functional, supplier]);
      expect(
        ontology.getAxiomsByType(
          data ? K.DATA_PROPERTY_DOMAIN_AXIOM : K.OBJECT_PROPERTY_DOMAIN_AXIOM,
        ).size,
      ).toBe(1);
      expect(
        ontology.getAxiomsByType(
          data
            ? K.FUNCTIONAL_DATA_PROPERTY_AXIOM
            : K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM,
        ).size,
      ).toBe(1);
      expect(metadata.getUnparsedTriples()).toEqual([]);
    },
  );
  it.each([false, true])(
    "uses the latest resource in the onProperty slot, q last %s",
    async (last) => {
      const { ontology, metadata } = await load([
        `:s owl:onProperty ${last ? ":t,:q" : ":q,:t"}; owl:someValuesFrom xsd:string .`,
        domain,
        functional,
      ]);
      expect(
        ontology.getAxiomsByType(K.FUNCTIONAL_DATA_PROPERTY_AXIOM).size,
      ).toBe(Number(last));
      expect(metadata.getUnparsedTriples()).toEqual(last ? [] : [unparsed]);
    },
  );
  it.each([
    ":q a owl:DatatypeProperty . :q rdfs:range :a . :a a owl:Class .",
    ":q a owl:ObjectProperty . :q rdfs:range xsd:string .",
  ])(
    "retains both functional readings with an opposing range %s",
    async (rows) => {
      const { ontology, metadata } = await load([domain, functional, rows]);
      for (const kind of [
        K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM,
        K.FUNCTIONAL_DATA_PROPERTY_AXIOM,
        K.OBJECT_PROPERTY_DOMAIN_AXIOM,
      ])
        expect(ontology.getAxiomsByType(kind).size).toBe(1);
      expect(metadata.getUnparsedTriples()).toEqual([]);
    },
  );
  it.each([false, true])(
    "uses a datatype known at the someValuesFrom statement, declared first %s",
    async (first) => {
      const rows = [
        ":j a rdfs:Datatype .",
        ":s owl:onProperty :q; owl:someValuesFrom :j .",
      ];
      const { ontology, metadata } = await load([
        ...(first ? rows : rows.reverse()),
        domain,
        functional,
      ]);
      expect(
        ontology.getAxiomsByType(
          first
            ? K.DATA_PROPERTY_DOMAIN_AXIOM
            : K.ANNOTATION_PROPERTY_DOMAIN_AXIOM,
        ).size,
      ).toBe(1);
      expect(metadata.getUnparsedTriples()).toEqual(first ? [] : [unparsed]);
    },
  );
  it.each([false, true])(
    "uses an imported logical role, data %s",
    async (data) => {
      const { ontology, metadata, documents } = await load(
        [...group, ":root a owl:Ontology; owl:imports :leaf ."],
        {
          stream: true,
          config: { remoteImports: true, missingImportHandling: "throw" },
          leaf: data
            ? ":q a owl:DatatypeProperty ."
            : ":q a owl:ObjectProperty .",
        },
      );
      expect(documents).toHaveLength(2);
      expect(ontology.getAxiomCount()).toBe(7);
      expect(
        ontology.getAxiomsByType(
          data ? K.DATA_PROPERTY_DOMAIN_AXIOM : K.OBJECT_PROPERTY_DOMAIN_AXIOM,
        ).size,
      ).toBe(1);
      expect(
        ontology.getAxiomsByType(
          data
            ? K.FUNCTIONAL_DATA_PROPERTY_AXIOM
            : K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM,
        ).size,
      ).toBe(1);
      expect(metadata.getUnparsedTriples()).toEqual([]);
    },
  );
  it.each([
    ["normative-v1", "compatible", 13],
    ["normative-v1", "preserve", 14],
    [java, "preserve", 14],
  ])(
    "keeps %s %s assertion handling separate",
    async (profile, parsingMode, count) => {
      const { ontology } = await load(group, {
        profile,
        config: { parsingMode },
      });
      expect(ontology.getAxiomCount()).toBe(count);
      expect(
        ontology.getAxiomsByType(K.OBJECT_PROPERTY_ASSERTION_AXIOM).size,
      ).toBe(7);
    },
  );
});
