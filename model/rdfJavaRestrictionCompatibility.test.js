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
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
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
  it("uses the Java class reading of a named datatype in a logical domain", async () => {
    const { ontology, metadata } = await load([
      ":j a rdfs:Datatype .",
      ":s owl:onProperty :q; owl:someValuesFrom :j .",
      ":q rdfs:domain :j .",
    ]);
    expect([
      ...ontology.getAxiomsByType(K.DATA_PROPERTY_DOMAIN_AXIOM),
    ]).toMatchObject([{ domain: { iri: { value: "urn:roles:j" } } }]);
    expect(metadata.getUnparsedTriples()).toEqual([]);
  });
  it("retains a data domain recovered from an anonymous datatype range", async () => {
    const { ontology } = await load([
      ':q a owl:AnnotationProperty; rdfs:domain :C; rdfs:range [ a rdfs:Datatype; owl:oneOf ("a") ] .',
    ]);
    expect(ontology.getAxiomsByType(K.DATA_PROPERTY_DOMAIN_AXIOM).size).toBe(1);
    expect(ontology.getAxiomsByType(K.DATA_PROPERTY_RANGE_AXIOM).size).toBe(1);
    expect(ontology.getAxiomCount()).toBe(3);
  });
  it.each([
    ["h", true],
    ["z", false],
  ])(
    "respects the JVM resource traversal for chain owner %s",
    async (name, early) => {
      const { ontology, metadata } = await load([
        domain,
        functional,
        ":q rdfs:range xsd:string .",
        `:${name} owl:propertyChainAxiom (:q :p) .`,
      ]);
      expect(
        ontology.getAxiomsByType(
          early ? K.OBJECT_PROPERTY_DOMAIN_AXIOM : K.DATA_PROPERTY_DOMAIN_AXIOM,
        ).size,
      ).toBe(1);
      expect(
        ontology.getAxiomsByType(K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM).size,
      ).toBe(Number(early));
      expect(
        ontology.getAxiomsByType(K.FUNCTIONAL_DATA_PROPERTY_AXIOM).size,
      ).toBe(1);
      expect(ontology.getAxiomCount()).toBe(early ? 5 : 4);
      expect(metadata.getUnparsedTriples()).toEqual([]);
    },
  );
  it.each([
    ["owl:Thing", false],
    ["xsd:string", true],
  ])("reuses the rdf:type range decision for %s", async (range, data) => {
    const { ontology, metadata } = await load([
      `<${type}> a owl:FunctionalProperty; rdfs:range ${range} .`,
    ]);
    expect(
      ontology.getAxiomsByType(
        data
          ? K.FUNCTIONAL_DATA_PROPERTY_AXIOM
          : K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM,
      ).size,
    ).toBe(1);
    expect(ontology.getAxiomCount()).toBe(2);
    expect(metadata.getUnparsedTriples()).toEqual([]);
  });
  it("observes an earlier onDataRange when replaying a later existential", async () => {
    const { ontology, metadata } = await load([
      ":p rdfs:range xsd:string .",
      ':C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:minQualifiedCardinality "1"^^xsd:nonNegativeInteger; owl:onDataRange :D ] .',
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :D ] .",
      domain,
      functional,
    ]);
    expect(ontology.getAxiomCount()).toBe(5);
    expect(ontology.getAxiomsByType(K.DATA_PROPERTY_DOMAIN_AXIOM).size).toBe(1);
    expect(
      ontology.getAxiomsByType(K.FUNCTIONAL_DATA_PROPERTY_AXIOM).size,
    ).toBe(1);
    expect(metadata.getUnparsedTriples()).toEqual([]);
  });
  it("uses a streamed data property for an assertion and its domain", async () => {
    const { ontology } = await load([
      ":C rdfs:subClassOf [a owl:Restriction; owl:onProperty :q; owl:someValuesFrom xsd:string] .",
      ':i :q "foo" .',
      domain,
      functional,
    ]);
    for (const kind of [
      K.DATA_PROPERTY_ASSERTION_AXIOM,
      K.DATA_PROPERTY_DOMAIN_AXIOM,
      K.FUNCTIONAL_DATA_PROPERTY_AXIOM,
    ])
      expect(ontology.getAxiomsByType(kind).size).toBe(1);
    expect(ontology.getAxiomCount()).toBe(4);
  });
  it("tries the object expression first for a dual class and datatype filler", async () => {
    const { ontology } = await load([
      ":D a owl:Class, rdfs:Datatype .",
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :D ] .",
    ]);
    expect([...ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM)]).toMatchObject([
      {
        superClass: {
          kind: K.OBJECT_SOME_VALUES_FROM,
          filler: { iri: { value: "urn:roles:D" } },
        },
      },
    ]);
  });
  it("consumes fallback domains when annotation axioms are disabled", async () => {
    const { ontology, metadata } = await load(
      [
        ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :i ] .",
        domain,
        functional,
      ],
      { config: { loadAnnotationAxioms: false } },
    );
    expect(ontology.getAxiomCount()).toBe(1);
    expect(metadata.getUnparsedTriples()).toEqual([unparsed]);
  });
  it.each([
    [
      ":a a owl:Class . " + functional,
      ":q",
      "<" + type + ">",
      "owl:FunctionalProperty",
      [unparsed],
    ],
    [
      "owl:onProperty a owl:ObjectProperty . :s owl:onProperty :q .",
      ":s",
      "owl:onProperty",
      ":q",
      [],
    ],
  ])(
    "consumes matching reification annotations without emitting %s",
    async (base, s, p, o, pending) => {
      const { ontology, metadata } = await load([
        base,
        `[] a owl:Axiom; owl:annotatedSource ${s}; owl:annotatedProperty ${p}; owl:annotatedTarget ${o}; rdfs:label "x" .`,
      ]);
      expect(ontology.getAxiomCount()).toBe(1);
      expect(metadata.getUnparsedTriples()).toEqual(pending);
    },
  );
  it.each([true, false])(
    "retains a streamed data assertion when annotations are %s",
    async (enabled) => {
      const { ontology, metadata } = await load(
        [
          ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom xsd:string ] .",
          ':x :q "v" .',
        ],
        { config: { loadAnnotationAxioms: enabled } },
      );
      expect(
        ontology.getAxiomsByType(K.DATA_PROPERTY_ASSERTION_AXIOM).size,
      ).toBe(1);
      expect(metadata.getUnparsedTriples()).toEqual([]);
    },
  );
  it("uses the established streaming role at a later subproperty link", async () => {
    const { ontology, metadata } = await load([
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom xsd:string ] .",
      ":q rdfs:subPropertyOf :p .",
      ":p a owl:FunctionalProperty; rdfs:domain :C .",
    ]);
    for (const kind of [
      K.SUB_DATA_PROPERTY_AXIOM,
      K.FUNCTIONAL_DATA_PROPERTY_AXIOM,
      K.DATA_PROPERTY_DOMAIN_AXIOM,
    ])
      expect(ontology.getAxiomsByType(kind).size).toBe(1);
    expect(metadata.getUnparsedTriples()).toEqual([]);
  });
  it("does not propagate a later existential backwards through a subproperty link", async () => {
    const { ontology, metadata } = await load([
      ":q rdfs:subPropertyOf :p .",
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom xsd:string ] .",
      ":p a owl:FunctionalProperty; rdfs:domain :C .",
    ]);
    expect(ontology.getAxiomsByType(K.SUB_ANNOTATION_PROPERTY_AXIOM).size).toBe(
      1,
    );
    expect(
      ontology.getAxiomsByType(K.ANNOTATION_PROPERTY_DOMAIN_AXIOM).size,
    ).toBe(1);
    expect(metadata.getUnparsedTriples()).toEqual([
      { ...unparsed, subject: named("urn:roles:p") },
    ]);
  });
  it("keeps a chain member typed by its earlier range dispatch", async () => {
    const { ontology } = await load([
      ":f rdfs:range xsd:string; rdfs:domain :C; a owl:FunctionalProperty .",
      ":h owl:propertyChainAxiom (:f :p) .",
    ]);
    expect(ontology.getAxiomsByType(K.DATA_PROPERTY_DOMAIN_AXIOM).size).toBe(1);
    expect(
      ontology.getAxiomsByType(K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM).size,
    ).toBe(0);
  });
  it.each([
    [11, "rdfs:domain :a", false],
    [12, "rdfs:domain :a", true],
    [12, "a owl:Class", false],
  ])(
    "counts pending resources for Java chain dispatch (%i %s)",
    async (n, row, object) => {
      const { ontology } = await load([
        domain,
        functional,
        ":q rdfs:range xsd:string .",
        ":z owl:propertyChainAxiom (:q :p) .",
        ...Array.from({ length: n }, (_, i) => `:f${i} ${row} .`),
      ]);
      expect(
        ontology.getAxiomsByType(K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM).size,
      ).toBe(Number(object));
      expect(
        ontology.getAxiomsByType(K.FUNCTIONAL_DATA_PROPERTY_AXIOM).size,
      ).toBe(1);
    },
  );
  const streamed = ":s owl:onProperty :q; owl:someValuesFrom xsd:string .";
  const some =
    ":C rdfs:subClassOf [ owl:onProperty :q; owl:someValuesFrom xsd:string ] .";
  const chain = ":h owl:propertyChainAxiom (:q :p) .";
  it.each([0, 1])(
    "checks the named operands inside a dual filler at depth %i",
    async (depth) => {
      const restriction =
        "[ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :D ]";
      const rows = [
        ":D a owl:Class, rdfs:Datatype .",
        `:C rdfs:subClassOf ${depth === 0 ? restriction : "[ a owl:Class; owl:complementOf " + restriction + " ]"} .`,
      ];
      await expect(
        load(rows, { config: { maxExpressionDepth: depth } }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxExpressionDepth",
      });
      expect(
        (
          await load(rows, { config: { maxExpressionDepth: depth + 1 } })
        ).ontology.getAxiomCount(),
      ).toBe(3);
    },
  );
  it("uses the datatype established by the range handler", async () => {
    const { ontology } = await load([
      ":r rdfs:range xsd:string, xsd:dayTimeDuration .",
      some,
      some.replace("xsd:string", "xsd:dayTimeDuration"),
    ]);
    expect(
      [...ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM)].map(
        (a) => a.superClass.kind,
      ),
    ).toEqual([K.DATA_SOME_VALUES_FROM, K.DATA_SOME_VALUES_FROM]);
  });
  it("uses the streamed property in later expression and equivalence readers", async () => {
    const { ontology } = await load([
      some,
      ":C rdfs:subClassOf [ owl:onProperty :q; owl:minCardinality 1 ] .",
      ":q owl:equivalentProperty :p . :p a owl:DatatypeProperty .",
    ]);
    expect(
      [...ontology.getAxiomsByType(K.SUBCLASS_OF_AXIOM)]
        .map((a) => a.superClass.kind)
        .sort(),
    ).toEqual([K.DATA_MIN_CARDINALITY, K.DATA_SOME_VALUES_FROM]);
    expect(
      ontology.getAxiomsByType(K.EQUIVALENT_DATA_PROPERTIES_AXIOM).size,
    ).toBe(1);
  });
  it.each([true, false])(
    "retains a resource-valued header annotation, annotations %s",
    async (enabled) => {
      const { ontology, metadata } = await load(
        [streamed, ":root a owl:Ontology; :q :x ."],
        { config: { loadAnnotationAxioms: enabled } },
      );
      expect(ontology.getAxiomCount()).toBe(0);
      expect([...ontology.getAnnotations()]).toMatchObject([
        {
          property: { iri: { value: "urn:roles:q" } },
          value: { value: "urn:roles:x" },
        },
      ]);
      expect(metadata.getUnparsedTriples()).toEqual([]);
    },
  );
  it.each([
    "owl:AnnotationProperty",
    "<http://www.w3.org/1999/02/22-rdf-syntax-ns#Property>",
  ])("keeps a streaming data domain alongside %s", async (role) => {
    const { ontology } = await load([
      some,
      `:q a ${role}, owl:FunctionalProperty .`,
      domain,
    ]);
    expect(ontology.getAxiomsByType(K.DATA_PROPERTY_DOMAIN_AXIOM).size).toBe(1);
  });
  it.each([
    ":q a owl:AsymmetricProperty .",
    ":p owl:inverseOf :q .",
    ":p a owl:ObjectProperty . :q rdfs:subPropertyOf :p .",
  ])("retains the independent object role from %s", async (evidence) => {
    const { ontology, metadata } = await load([
      ":q a owl:AnnotationProperty .",
      functional,
      evidence,
    ]);
    expect(
      ontology.getAxiomsByType(K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM).size,
    ).toBe(1);
    expect(metadata.getUnparsedTriples()).toEqual([]);
  });
  it("keeps the annotation-only functional type when the object declaration follows the link", async () => {
    const { metadata } = await load([
      ":q a owl:AnnotationProperty .",
      functional,
      ":q rdfs:subPropertyOf :p . :p a owl:ObjectProperty .",
    ]);
    expect(metadata.getUnparsedTriples()).toEqual([unparsed]);
  });
  it("retains a data existential over rdf:type during functional dispatch", async () => {
    const { ontology, metadata } = await load([
      some.replace(":q", "<" + type + ">"),
      `<${type}> a owl:FunctionalProperty; rdfs:domain :C .`,
    ]);
    expect(ontology.getAxiomCount()).toBe(3);
    expect(
      ontology.getAxiomsByType(K.FUNCTIONAL_DATA_PROPERTY_AXIOM).size,
    ).toBe(1);
    expect(metadata.getUnparsedTriples()).toEqual([]);
  });
  it("keeps the streaming link when rdf:type also has an annotation role", async () => {
    const { ontology } = await load([
      `<${type}> a owl:AnnotationProperty .`,
      some,
      ":q rdfs:subPropertyOf :p . :p a owl:FunctionalProperty; rdfs:domain :C .",
    ]);
    expect(
      ontology.getAxiomsByType(K.FUNCTIONAL_DATA_PROPERTY_AXIOM).size,
    ).toBe(1);
    expect(ontology.getAxiomsByType(K.SUB_DATA_PROPERTY_AXIOM).size).toBe(1);
  });
  it("keeps disjoint data uses local when translating an object chain", async () => {
    const { ontology } = await load([
      streamed,
      ":q owl:propertyDisjointWith :r . :r a owl:DatatypeProperty .",
      chain,
    ]);
    expect(
      ontology.getAxiomsByType(K.DISJOINT_DATA_PROPERTIES_AXIOM).size,
    ).toBe(1);
    expect(ontology.getAxiomsByType(K.SUB_PROPERTY_CHAIN_AXIOM).size).toBe(1);
  });
  it.each([
    [":r :q :p", K.SUB_OBJECT_PROPERTY_AXIOM],
    [":r :q", K.SUB_ANNOTATION_PROPERTY_AXIOM],
  ])(
    "uses only the roles of the actual list members %s",
    async (members, kind) => {
      const { ontology } = await load([
        ...(kind === K.SUB_OBJECT_PROPERTY_AXIOM ? [streamed] : []),
        ":r a owl:ObjectProperty .",
        `[] a owl:AllDisjointProperties; owl:members (${members}) .`,
        ":q rdfs:subPropertyOf :p .",
      ]);
      expect(ontology.getAxiomsByType(kind).size).toBe(1);
    },
  );
  it.each(["a :C", "rdfs:subClassOf :C"])(
    "keeps streaming %s statements out of pending resource sizing",
    async (tail) => {
      const { ontology } = await load([
        domain,
        functional,
        ":q rdfs:range xsd:string .",
        ":z owl:propertyChainAxiom (:q :p) .",
        ...Array.from({ length: 12 }, (_, i) => `:f${i} ${tail} .`),
      ]);
      expect(
        ontology.getAxiomsByType(K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM).size,
      ).toBe(0);
    },
  );
  it.each([false, true])(
    "orders colliding subjects by their first pending source triple, owner first %s",
    async (first) => {
      const owner = ":a owl:propertyChainAxiom (:q :p) .";
      const property = ":q rdfs:range xsd:string; a owl:FunctionalProperty .";
      const { ontology } = await load(
        first
          ? [owner, property]
          : [":a a owl:ObjectProperty .", property, owner],
      );
      expect(
        ontology.getAxiomsByType(K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM).size,
      ).toBe(Number(!first));
    },
  );
  it.each([true, false])(
    "uses a reified chain before ordinary property handlers, annotations %s",
    async (enabled) => {
      const { ontology } = await load(
        [
          "_:list rdf:first :q; rdf:rest (:p) .",
          ":z owl:propertyChainAxiom _:list .",
          domain,
          functional,
          '[] a owl:Axiom; owl:annotatedSource :z; owl:annotatedProperty owl:propertyChainAxiom; owl:annotatedTarget _:list; rdfs:label "test" .',
        ],
        { config: { loadAnnotationAxioms: enabled } },
      );
      expect(
        [...ontology.getAxiomsByType(K.SUB_PROPERTY_CHAIN_AXIOM)][0]
          .annotations,
      ).toHaveLength(1);
      expect(
        ontology.getAxiomsByType(K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM).size,
      ).toBe(1);
    },
  );
  it.each([true, false])(
    "does not apply an ordinary chain to an already reified property type, annotations %s",
    async (enabled) => {
      const { ontology } = await load(
        [
          ":q rdfs:range xsd:string .",
          functional,
          chain,
          `[] a owl:Axiom; owl:annotatedSource :q; owl:annotatedProperty <${type}>; owl:annotatedTarget owl:FunctionalProperty; rdfs:label "hi" .`,
        ],
        { config: { loadAnnotationAxioms: enabled } },
      );
      expect(
        ontology.getAxiomsByType(K.FUNCTIONAL_OBJECT_PROPERTY_AXIOM).size,
      ).toBe(0);
      expect(
        [...ontology.getAxiomsByType(K.FUNCTIONAL_DATA_PROPERTY_AXIOM)][0]
          .annotations,
      ).toHaveLength(1);
    },
  );
  it.each(["onClass", "onDataRange"])(
    "retains a reified owl:%s assertion",
    async (predicate) => {
      const { ontology } = await load([
        `owl:${predicate} a owl:ObjectProperty . :s owl:${predicate} :a . [] a owl:Axiom; owl:annotatedSource :s; owl:annotatedProperty owl:${predicate}; owl:annotatedTarget :a; rdfs:label "test" .`,
      ]);
      expect(
        [...ontology.getAxiomsByType(K.OBJECT_PROPERTY_ASSERTION_AXIOM)][0]
          ?.annotations,
      ).toHaveLength(1);
    },
  );
  it.each([":q", "<" + type + ">"])(
    "keeps the data property %s across an earlier literal use",
    async (prop) => {
      const { ontology, metadata } = await load([
        ":p rdfs:range xsd:string .",
        `:C rdfs:subClassOf [ a owl:Restriction; owl:onProperty ${prop}; owl:hasValue "foo" ] .`,
        ...(prop === ":q" ? [":D owl:equivalentClass xsd:string ."] : []),
        `:C rdfs:subClassOf [ a owl:Restriction; owl:onProperty ${prop}; owl:someValuesFrom ${prop === ":q" ? ":D" : "xsd:string"} ] .`,
        `${prop} a owl:FunctionalProperty; rdfs:domain :C .`,
      ]);
      expect(
        ontology.getAxiomsByType(K.FUNCTIONAL_DATA_PROPERTY_AXIOM).size,
      ).toBe(1);
      expect(ontology.getAxiomsByType(K.DATA_PROPERTY_DOMAIN_AXIOM).size).toBe(
        1,
      );
      expect(metadata.getUnparsedTriples()).toEqual([]);
    },
  );
  it("retains the reified domain payload without standalone annotations", async () => {
    const { ontology, metadata } = await load(
      [
        ":q rdfs:range xsd:string .",
        domain,
        chain,
        '[] a owl:Axiom; owl:annotatedSource :q; owl:annotatedProperty rdfs:domain; owl:annotatedTarget :a; rdfs:label "hi" .',
      ],
      { config: { loadAnnotationAxioms: false } },
    );
    expect(
      [...ontology.getAxiomsByType(K.DATA_PROPERTY_DOMAIN_AXIOM)][0]
        .annotations,
    ).toHaveLength(1);
    expect(metadata.getUnparsedTriples()).toEqual([]);
  });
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
