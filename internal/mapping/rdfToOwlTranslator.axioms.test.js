import { OWLManager } from "../../apibinding/index.js";
import { OWLDocumentFormats } from "../../formats/index.js";
import { StringDocumentSource, StringDocumentTarget } from "../../io/index.js";
import {
  IRI,
  OWLDataFactory,
  OWLObjectKind,
  OWLOntologyLoaderConfiguration,
} from "../../model/index.js";
import { rdfDataFactory, rdfDatasetFactory } from "../rdfjs/environment.js";
import { RdfToOwlTranslator } from "./rdfToOwlTranslator.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const OWL = "http://www.w3.org/2002/07/owl#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const EX = "https://example.com/";

const nn = (value) => rdfDataFactory.namedNode(value);
const bn = (value) => rdfDataFactory.blankNode(value);
const literal = (...values) => rdfDataFactory.literal(...values);
const q = (...values) => rdfDataFactory.quad(...values);
const datasetOf = (...quads) => rdfDatasetFactory.dataset(quads.flat());
const declaration = (subject, type) => q(subject, nn(`${RDF}type`), nn(type));

const rdfList = (name, values) => {
  const quads = [];
  let head = nn(`${RDF}nil`);
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const node = bn(`${name}-${index}`);
    quads.push(q(node, nn(`${RDF}first`), values[index]));
    quads.push(q(node, nn(`${RDF}rest`), head));
    head = node;
  }
  return { head, quads };
};

const expectAxiomCount = (ontology, kind, size = 1) =>
  expect(ontology.getAxiomsByType(kind)).toHaveProperty("size", size);

describe("RdfToOwlTranslator axiom reconstruction", () => {
  const loadProperties = async (
    behaviorProfileId,
    body,
    options = {},
    settings = {},
  ) => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId,
      ...settings,
    });
    const result = await manager.loadOntologyGraphFromOntologyDocument(
      new StringDocumentSource(
        `
        @prefix : <${EX}> .
        @prefix rdf: <${RDF}> .
        @prefix rdfs: <${RDFS}> .
        @prefix owl: <${OWL}> .
        @prefix xsd: <${XSD}> .
        :root a owl:Ontology .
        ${body}
      `,
        { format: "turtle" },
      ),
      { parsingMode: "compatible", ...options },
    );
    return {
      factory: manager.getOWLDataFactory(),
      manager,
      ontology: result.ontology,
      diagnostics: result.documents[0].context.diagnostics,
      resolution: result.documents[0].context.diagnostics.find(
        (d) =>
          d.iri === EX + "p" &&
          d.code.startsWith("RDF_PROPERTY_CATEGORY_PUNNING"),
      ),
    };
  };

  it.each(["normative-v1", "java-owlapi-5.5.1"])(
    "%s resolves conflicting anonymous class and literal ranges as a set",
    async (profile) => {
      const oneOf = "[ a owl:Class; owl:oneOf (:a :b) ]";
      for (const ranges of [
        oneOf + ", rdfs:Literal",
        "rdfs:Literal, " + oneOf,
      ]) {
        const { factory, ontology, resolution } = await loadProperties(
          profile,
          `
          :p a owl:DatatypeProperty, owl:ObjectProperty; rdfs:range ${ranges} .
          :s :p "Title" .
        `,
        );
        expect(resolution).toMatchObject({
          resolvedCategory: "data",
          evidence: "range",
        });
        const iri = IRI.create(EX + "p");
        const data = factory.getOWLDataProperty(iri);
        const object = factory.getOWLObjectProperty(iri);
        const individual = (name) =>
          factory.getOWLNamedIndividual(IRI.create(EX + name));
        const expected = [
          factory.getOWLDeclarationAxiom(data),
          factory.getOWLDeclarationAxiom(object),
          factory.getOWLDataPropertyRangeAxiom(
            data,
            factory.getOWLDatatype(IRI.create(RDFS + "Literal")),
          ),
          factory.getOWLObjectPropertyRangeAxiom(
            object,
            factory.getOWLObjectOneOf([individual("a"), individual("b")]),
          ),
          factory.getOWLDataPropertyAssertionAxiom(
            data,
            individual("s"),
            factory.getOWLLiteral("Title"),
          ),
        ];
        expect(ontology.getAxiomCount()).toBe(expected.length);
        for (const axiom of expected)
          expect(ontology.containsAxiom(axiom)).toBe(true);
      }
    },
  );

  it.each(["normative-v1", "java-owlapi-5.5.1"])(
    "%s carries only object evidence through anonymous inverse properties",
    async (profile) => {
      for (const [otherRole, supers, evidence] of [
        ["AnnotationProperty", "rdfs:label .", "precedence"],
        [
          "DatatypeProperty",
          ":d, :o . :d a owl:DatatypeProperty . :o a owl:ObjectProperty .",
          "inferred",
        ],
        [
          "DatatypeProperty",
          ":d . :d a owl:DatatypeProperty; rdfs:subPropertyOf :o . :o a owl:ObjectProperty .",
          "inferred",
        ],
      ]) {
        const { factory, ontology, resolution } = await loadProperties(
          profile,
          `
          :p a owl:ObjectProperty, owl:${otherRole}; rdfs:subPropertyOf _:inv .
          _:inv owl:inverseOf :other; rdfs:subPropertyOf ${supers}
        `,
        );
        expect(resolution).toMatchObject({
          resolvedCategory: "object",
          evidence,
        });
        const property = (name) =>
          factory.getOWLObjectProperty(IRI.create(EX + name));
        expect(
          ontology.containsAxiom(
            factory.getOWLSubObjectPropertyOfAxiom(
              property("p"),
              factory.getOWLObjectInverseOf(property("other")),
            ),
          ),
        ).toBe(true);
      }
    },
  );

  it.each([
    [
      ":q, :d . :q rdfs:subPropertyOf :o . :o a owl:ObjectProperty . :d a owl:DatatypeProperty .",
      "data",
    ],
    [
      ":o, :d . :d a owl:DatatypeProperty . :o a owl:ObjectProperty .",
      "object",
    ],
  ])(
    "retains nearest named evidence and resolves equal distances in outgoing order (%#)",
    async (supers, resolvedCategory) => {
      const { resolution } = await loadProperties(
        "normative-v1",
        `
      :p a owl:ObjectProperty, owl:DatatypeProperty; rdfs:subPropertyOf ${supers}
    `,
      );
      expect(resolution).toMatchObject({
        resolvedCategory,
        evidence: "inferred",
      });
    },
  );

  const mixedProperty =
    ":p a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range owl:Thing, rdfs:Literal .";

  it("uses the retained Java data role for a literal without changing the object range winner", async () => {
    const { ontology, factory, resolution } = await loadProperties(
      "java-owlapi-5.5.1",
      ':p a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range rdfs:Resource . :s :p "book" .',
    );
    expect(resolution).toMatchObject({
      resolvedCategory: "object",
      evidence: "range",
    });
    expect(
      ontology.containsAxiom(
        factory.getOWLDataPropertyAssertionAxiom(
          factory.getOWLDataProperty(IRI.create(EX + "p")),
          factory.getOWLNamedIndividual(IRI.create(EX + "s")),
          factory.getOWLLiteral("book"),
        ),
      ),
    ).toBe(true);
    expectAxiomCount(ontology, OWLObjectKind.ANNOTATION_ASSERTION_AXIOM, 0);
    expect(ontology.getAxiomCount()).toBe(4);
  });

  const entity = (kind, iri) => ["OWL" + kind, ["IRI", iri]];
  const op = (name) => entity("ObjectProperty", EX + name);
  const dp = (name) => entity("DataProperty", EX + name);
  const datatype = (iri) => entity("Datatype", iri);
  const ax = (kind, ...args) => ["OWL" + kind + "Axiom", ...args, []];
  const decl = (value) => ax("Declaration", value);
  const recoveredRange = () =>
    ax(
      "ObjectPropertyRange",
      op("p"),
      entity(
        "Class",
        expect.stringMatching(
          /^http:\/\/org\.semanticweb\.owlapi\/error#Error\d+$/,
        ),
      ),
    );
  const untyped = (name, resolvedCategory) => ({
    code: "RDF_UNTYPED_PROPERTY",
    iri: EX + name,
    resolvedCategory,
  });
  const punned = (resolvedCategory) => ({
    code: "RDF_PROPERTY_CATEGORY_PUNNING",
    iri: EX + "p",
    declaredCategories: ["data", "object"],
    evidence: "range",
    resolvedCategory,
  });
  const expectJavaRanges = (
    { manager, ontology, diagnostics },
    expected,
    warnings = [],
    plural = false,
  ) => {
    const tuples = [...ontology.getAxioms()].map((a) => a.toStructuralTuple());
    expect(tuples).toHaveLength(expected.length);
    expect(tuples).toEqual(expect.arrayContaining(expected));
    const pending = manager
      .getOntologyFormat(ontology)
      .getOntologyLoaderMetaData()
      .getUnparsedTriples();
    const ordered = [
      { code: "RDF_DATASET_GRAPHS_MERGED", sourceGraphCount: 1 },
      ...warnings,
    ];
    if (plural) {
      expect(pending).toEqual([
        {
          subject: {
            termType: "BlankNode",
            value: expect.stringMatching(/_g_1$/),
          },
          predicate: { termType: "NamedNode", value: OWL + "onProperties" },
          object: {
            termType: "BlankNode",
            value: expect.stringMatching(/_g_2$/),
          },
        },
      ]);
      ordered.push({ code: "RDF_UNCONSUMED_OWL_TRIPLE", quad: pending[0] });
    } else expect(pending).toEqual([]);
    expect(diagnostics).toMatchObject(ordered);
  };

  it("keeps the Java object range and reads its literal hasValue as data", async () => {
    const result = await loadProperties(
      "java-owlapi-5.5.1",
      ":p a owl:ObjectProperty; rdfs:range [ a owl:Restriction; owl:onProperty :p; owl:hasValue 42 ] .",
    );
    expectJavaRanges(result, [
      decl(op("p")),
      ax("ObjectPropertyRange", op("p"), [
        "OWLDataHasValue",
        dp("p"),
        ["OWLLiteral", "42", "", datatype(XSD + "integer")],
      ]),
    ]);
  });

  it.each(["owl:Thing, rdfs:Literal", "rdfs:Literal, owl:Thing"])(
    "keeps Java resource and literal assertions under the data winner for %s",
    async (ranges) => {
      const { ontology, factory, resolution } = await loadProperties(
        "java-owlapi-5.5.1",
        `:p a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range ${ranges} . :s :p :o, "book" .`,
      );
      expect(resolution).toMatchObject({
        resolvedCategory: "data",
        evidence: "range",
      });
      const p = IRI.create(EX + "p");
      const s = factory.getOWLNamedIndividual(IRI.create(EX + "s"));
      expect(
        ontology.containsAxiom(
          factory.getOWLObjectPropertyAssertionAxiom(
            factory.getOWLObjectProperty(p),
            s,
            factory.getOWLNamedIndividual(IRI.create(EX + "o")),
          ),
        ),
      ).toBe(true);
      expect(
        ontology.containsAxiom(
          factory.getOWLDataPropertyAssertionAxiom(
            factory.getOWLDataProperty(p),
            s,
            factory.getOWLLiteral("book"),
          ),
        ),
      ).toBe(true);
      expect(ontology.getAxiomCount()).toBe(6);
    },
  );

  it.each([
    "owl:inverseOf :other",
    "rdfs:subPropertyOf [ owl:inverseOf :other ]",
  ])(
    "keeps the Java object role for %s independently of the range winner",
    async (statement) => {
      const { ontology, factory, resolution } = await loadProperties(
        "java-owlapi-5.5.1",
        `${mixedProperty} :p ${statement} . :other a owl:ObjectProperty .`,
      );
      expect(resolution).toMatchObject({
        resolvedCategory: "data",
        evidence: "range",
      });
      const p = factory.getOWLObjectProperty(IRI.create(EX + "p"));
      const other = factory.getOWLObjectProperty(IRI.create(EX + "other"));
      const expected = statement.startsWith("owl:inverseOf")
        ? factory.getOWLInverseObjectPropertiesAxiom(p, other)
        : factory.getOWLSubObjectPropertyOfAxiom(
            p,
            factory.getOWLObjectInverseOf(other),
          );
      expect(ontology.containsAxiom(expected)).toBe(true);
      expect(ontology.getAxiomCount()).toBe(6);
    },
  );

  it.each(["rdfs:Resource, rdfs:Literal", "rdfs:Literal, rdfs:Resource"])(
    "retains both Java data ranges for %s independent of domain order",
    async (ranges) => {
      const property = `:p a owl:DatatypeProperty, owl:ObjectProperty; rdfs:range ${ranges} .`;
      const domain = ":q a owl:ObjectProperty; rdfs:domain rdfs:Resource .";
      for (const body of [property + " " + domain, domain + " " + property]) {
        const result = await loadProperties("java-owlapi-5.5.1", body);
        expectJavaRanges(
          result,
          [
            decl(dp("p")),
            decl(op("p")),
            decl(op("q")),
            ax("DataPropertyRange", dp("p"), datatype(RDFS + "Resource")),
            ax("DataPropertyRange", dp("p"), datatype(RDFS + "Literal")),
            ax(
              "ObjectPropertyDomain",
              op("q"),
              entity("Class", RDFS + "Resource"),
            ),
          ],
          [punned("data")],
        );
      }
    },
  );

  it("uses the Java data role inside an object range on the same property", async () => {
    const { ontology, factory, resolution } = await loadProperties(
      "java-owlapi-5.5.1",
      ":p a owl:DatatypeProperty, owl:ObjectProperty; rdfs:range [ a owl:Restriction; owl:onProperty :p; owl:hasValue 42 ] .",
    );
    const p = IRI.create(EX + "p");
    expect(resolution).toMatchObject({
      resolvedCategory: "object",
      evidence: "range",
    });
    expect(
      ontology.containsAxiom(
        factory.getOWLObjectPropertyRangeAxiom(
          factory.getOWLObjectProperty(p),
          factory.getOWLDataHasValue(
            factory.getOWLDataProperty(p),
            factory.getOWLLiteral("42", IRI.create(XSD + "integer")),
          ),
        ),
      ),
    ).toBe(true);
    expect(ontology.getAxiomCount()).toBe(3);
  });

  it("recovers a Java object range and retains the unmatched plural property link", async () => {
    const result = await loadProperties(
      "java-owlapi-5.5.1",
      `
      :p a rdf:Property; rdfs:subPropertyOf :other; rdfs:domain :C; rdfs:range [
        a owl:Restriction; owl:onProperties (:d :e); owl:someValuesFrom <${XSD}string>
      ] . :other a owl:ObjectProperty . :d a owl:DatatypeProperty . :e a owl:DatatypeProperty .
    `,
    );
    expectJavaRanges(
      result,
      [
        decl(op("other")),
        decl(dp("d")),
        decl(dp("e")),
        recoveredRange(),
        ax("ObjectPropertyDomain", op("p"), entity("Class", EX + "C")),
        ax("SubObjectPropertyOf", op("p"), op("other")),
      ],
      [untyped("p", "object")],
      true,
    );
  });

  const javaProfile = "java-owlapi-5.5.1";
  const directRange = ":q rdfs:range xsd:string .";
  const inOrders = (...parts) => [parts.join(" "), parts.reverse().join(" ")];

  it("keeps a chained Java datatype definition local to equivalence dispatch", async () => {
    const { ontology } = await loadProperties(
      javaProfile,
      `
      :D a rdfs:Datatype; owl:equivalentClass :C .
      :C owl:equivalentClass [ a rdfs:Datatype; owl:oneOf ("a" "b") ] .
      :C a owl:Class; rdfs:subClassOf :Base .
    `,
    );
    const definitions = [
      ...ontology.getAxiomsByType(OWLObjectKind.DATATYPE_DEFINITION_AXIOM),
    ];
    expect(definitions.map((axiom) => axiom.datatype.iri.value).sort()).toEqual(
      [EX + "C", EX + "D"],
    );
    expectAxiomCount(ontology, OWLObjectKind.SUBCLASS_OF_AXIOM);
  });

  it.each(["owl:DeprecatedClass", "owl:DeprecatedProperty"])(
    "keeps the Java %s handler separate from class evidence",
    async (type) => {
      for (const body of inOrders(
        `:s a ${type} .`,
        `:D a rdfs:Datatype; owl:equivalentClass ${type} .`,
      )) {
        const { ontology } = await loadProperties(javaProfile, body);
        expectAxiomCount(ontology, OWLObjectKind.DATATYPE_DEFINITION_AXIOM);
        expectAxiomCount(ontology, OWLObjectKind.ANNOTATION_ASSERTION_AXIOM);
      }
    },
  );

  it("keeps structural list types out of Java equivalence evidence", async () => {
    const { ontology } = await loadProperties(
      javaProfile,
      `
      _:list a rdf:List; rdf:first :a; rdf:rest rdf:nil .
      :A owl:oneOf _:list .
      :D a rdfs:Datatype; owl:equivalentClass rdf:List .
    `,
    );
    expectAxiomCount(ontology, OWLObjectKind.DATATYPE_DEFINITION_AXIOM);
  });

  it("keeps the Java domain of a property enclosing an inverse restriction", async () => {
    for (const body of inOrders(
      ":s a [a owl:Restriction; owl:onProperty :u; owl:someValuesFrom [a owl:Restriction; owl:onProperty _:i; owl:someValuesFrom :D]] .",
      "_:i owl:inverseOf :p .",
      "[] a owl:AllDisjointProperties; owl:members (_:i :u) .",
      ":u rdfs:domain :B .",
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      const [domain] = ontology.getAxiomsByType(
        OWLObjectKind.OBJECT_PROPERTY_DOMAIN_AXIOM,
      );
      expect(domain).toMatchObject({
        property: { iri: { value: EX + "u" } },
        domain: { iri: { value: EX + "B" } },
      });
      expectAxiomCount(
        ontology,
        OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM,
      );
      expectAxiomCount(ontology, OWLObjectKind.CLASS_ASSERTION_AXIOM);
      expectAxiomCount(
        ontology,
        OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM,
        0,
      );
    }
  });

  it.each([true, false])(
    "keeps a Java range subject's annotation local when its predicate is in a chain (annotations=%s)",
    async (loadAnnotationAxioms) => {
      for (const body of inOrders(
        ":p rdfs:range :D; :u :v .",
        ":h owl:propertyChainAxiom (:u :o) .",
      )) {
        const { ontology } = await loadProperties(javaProfile, body, {
          loadAnnotationAxioms,
        });
        expectAxiomCount(ontology, OWLObjectKind.SUB_PROPERTY_CHAIN_AXIOM);
        expectAxiomCount(ontology, OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM);
        expectAxiomCount(
          ontology,
          OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
          Number(loadAnnotationAxioms),
        );
      }
    },
  );

  it("uses a Java datatype operand without retyping a later subclass", async () => {
    const { ontology } = await loadProperties(
      javaProfile,
      ":D a rdfs:Datatype; owl:equivalentClass :C . :C a owl:Class; rdfs:subClassOf :Base .",
    );
    expectAxiomCount(ontology, OWLObjectKind.DATATYPE_DEFINITION_AXIOM);
    expectAxiomCount(ontology, OWLObjectKind.SUBCLASS_OF_AXIOM);
  });

  it.each([
    ":s a :C .",
    ":C rdfs:subClassOf :A .",
    ":A owl:disjointWith :C .",
    ":root owl:imports :types .",
  ])("observes only preceding Java class uses from %s", async (use) => {
    const settings = {
      documentLoader: {
        load: () =>
          new StringDocumentSource(
            "Ontology(<https://example.com/types> Declaration(Class(<https://example.com/C>)))",
            {
              format: OWLDocumentFormats.FUNCTIONAL,
              documentIRI: EX + "types",
            },
          ),
      },
    };
    for (const [index, body] of inOrders(
      use,
      ":D owl:equivalentClass :C .",
    ).entries()) {
      const { ontology } = await loadProperties(
        javaProfile,
        ":D a rdfs:Datatype . " + body,
        {},
        settings,
      );
      expectAxiomCount(
        ontology,
        OWLObjectKind.DATATYPE_DEFINITION_AXIOM,
        index,
      );
      expectAxiomCount(
        ontology,
        OWLObjectKind.EQUIVALENT_CLASSES_AXIOM,
        1 - index,
      );
    }
  });

  it("defers Java anonymous class evidence until its definition", async () => {
    for (const [index, body] of inOrders(
      ":D a rdfs:Datatype; owl:equivalentClass _:x, :C .",
      "_:x a owl:Class; owl:complementOf :Y .",
    ).entries()) {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(
        ontology,
        OWLObjectKind.DATATYPE_DEFINITION_AXIOM,
        1 - index,
      );
      expectAxiomCount(
        ontology,
        OWLObjectKind.EQUIVALENT_CLASSES_AXIOM,
        1 + index,
      );
    }
  });

  it.each([true, false])(
    "uses a Java existential witness only after its property slot (annotations=%s)",
    async (loadAnnotationAxioms) => {
      for (const [index, slots] of [
        "owl:onProperty :q; owl:someValuesFrom xsd:string",
        "owl:someValuesFrom xsd:string; owl:onProperty :q",
      ].entries()) {
        const restriction = `:C rdfs:subClassOf [ a owl:Restriction; ${slots} ] .`;
        const { ontology } = await loadProperties(
          javaProfile,
          `:q rdfs:range owl:Thing . ${restriction} :s :q "v" .`,
          { loadAnnotationAxioms },
        );
        expectAxiomCount(
          ontology,
          OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM,
          1 - index,
        );
        expectAxiomCount(
          ontology,
          OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
          index * Number(loadAnnotationAxioms),
        );
        const punned = await loadProperties(
          javaProfile,
          `:D a owl:Class, rdfs:Datatype . :q rdfs:range :D, xsd:string . ${restriction}`,
        );
        expectAxiomCount(
          punned.ontology,
          OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM,
          index,
        );
        expectAxiomCount(
          punned.ontology,
          OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM,
          2 - index,
        );
      }
    },
  );

  it("keeps Java existential data evidence out of sibling fillers", async () => {
    for (const restrictions of inOrders(
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom xsd:string ] .",
      ":B rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:allValuesFrom :D ] .",
    )) {
      const { ontology } = await loadProperties(
        javaProfile,
        `:q rdfs:range xsd:string . :D a owl:Class, rdfs:Datatype . ${restrictions}`,
      );
      expect(
        [...ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM)]
          .map((a) => a.superClass.kind)
          .sort(),
      ).toEqual(["OWLDataSomeValuesFrom", "OWLObjectAllValuesFrom"]);
    }
  });

  it("intersects resolved Java range roles at subproperty endpoints", async () => {
    for (const [index, body] of inOrders(
      ":D a owl:Class, rdfs:Datatype .",
      ":p a owl:DatatypeProperty; rdfs:range :D .",
      ":q a owl:ObjectProperty; rdfs:subPropertyOf :p .",
    ).entries()) {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(
        ontology,
        index === 0
          ? OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM
          : OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM,
      );
      expectAxiomCount(
        ontology,
        index === 0
          ? OWLObjectKind.SUB_DATA_PROPERTY_AXIOM
          : OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM,
      );
    }
  });

  const inverseList =
    "_:i owl:inverseOf :p . [] a owl:AllDisjointProperties; owl:members (:q _:i :b) .";
  it.each([true, false])(
    "distinguishes Java inverse use from definition preloading (attached=%s)",
    async (attached) => {
      const expression =
        "[ a owl:Class; owl:complementOf [ a owl:Restriction; owl:onProperty _:i; owl:someValuesFrom :D ] ] .";
      const { ontology } = await loadProperties(
        javaProfile,
        inverseList + (attached ? " :C rdfs:subClassOf " : " ") + expression,
      );
      expectAxiomCount(ontology, OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM);
      expectAxiomCount(
        ontology,
        OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM,
        Number(!attached),
      );
    },
  );

  it("reads Java blank key identifiers independently of inverse ownership", async () => {
    for (const keys of inOrders(
      "[] a owl:Restriction; owl:onProperty _:i; owl:hasSelf true; owl:hasKey (_:i) .",
      ":C owl:hasKey (_:i) .",
    )) {
      const { ontology } = await loadProperties(
        javaProfile,
        inverseList + " " + keys,
      );
      expect(
        [...ontology.getAxiomsByType(OWLObjectKind.HAS_KEY_AXIOM)].map(
          (key) => key.objectProperties[0].iri?.value,
        ),
      ).toEqual(["_:genid-nodeid-_:i", "_:genid-nodeid-_:i"]);
      expectAxiomCount(
        ontology,
        OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM,
        0,
      );
    }
  });

  it.each([
    [":C a owl:Class; owl:equivalentClass xsd:string .", 1],
    [":D a rdfs:Datatype; owl:equivalentClass :C . :C a owl:Class .", 1],
    [":C a owl:Class . :D a rdfs:Datatype; owl:equivalentClass :C .", 0],
    [":C a owl:Class; owl:equivalentClass :D . :D a rdfs:Datatype .", 0],
    [":D a rdfs:Datatype . :C a owl:Class; owl:equivalentClass :D .", 1],
    [
      ":D a rdfs:Datatype, owl:Class . :C a owl:Class; owl:equivalentClass :D .",
      0,
    ],
  ])(
    "keeps the Java role dispatched at a named equivalence in %s",
    async (body, count) => {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(
        ontology,
        OWLObjectKind.DATATYPE_DEFINITION_AXIOM,
        count,
      );
      expectAxiomCount(
        ontology,
        OWLObjectKind.EQUIVALENT_CLASSES_AXIOM,
        1 - count,
      );
    },
  );

  it("uses the Java data fallback locally for undeclared key members", async () => {
    for (const body of inOrders(
      "[] a owl:AllDisjointProperties; owl:members (:q :p :b) .",
      ":p a owl:ObjectProperty . :C owl:hasKey (:q :p) .",
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(ontology, OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM);
      const [key] = ontology.getAxiomsByType(OWLObjectKind.HAS_KEY_AXIOM);
      expect(key.dataProperties.map((p) => p.iri.value)).toEqual([EX + "q"]);
      expect(key.objectProperties.map((p) => p.iri.value)).toEqual([EX + "p"]);
    }
  });

  it.each(["allValuesFrom", "someValuesFrom"])(
    "selects a Java %s filler independently from a punned range",
    async (quantifier) => {
      for (const body of inOrders(
        ":D a owl:Class, rdfs:Datatype . :q rdfs:range :D .",
        `:C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:${quantifier} xsd:string ] .`,
      )) {
        const { ontology } = await loadProperties(javaProfile, body);
        const some = quantifier === "someValuesFrom";
        expectAxiomCount(
          ontology,
          some
            ? OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM
            : OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM,
        );
        const [sub] = ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM);
        expect(sub.superClass).toMatchObject({
          kind: some ? "OWLDataSomeValuesFrom" : "OWLDataAllValuesFrom",
          filler: { iri: { value: XSD + "string" } },
        });
      }
    },
  );

  it.each([":D", "xsd:string"])(
    "retains Java annotation domains on a property with only a %s range",
    async (range) => {
      for (const body of inOrders(
        `:p rdfs:range ${range} .`,
        ":p :u :v .",
        ":u rdfs:domain :C .",
      )) {
        for (const loadAnnotationAxioms of [true, false]) {
          const { ontology } = await loadProperties(javaProfile, body, {
            loadAnnotationAxioms,
          });
          const count = Number(loadAnnotationAxioms);
          expectAxiomCount(
            ontology,
            OWLObjectKind.ANNOTATION_PROPERTY_DOMAIN_AXIOM,
            count,
          );
          expectAxiomCount(
            ontology,
            OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
            count,
          );
          expect(ontology.getAxiomCount()).toBe(1 + 2 * count);
        }
      }
    },
  );

  it("intersects object ranges and declarations at Java subproperty endpoints", async () => {
    for (const body of inOrders(
      ":p a owl:DatatypeProperty; rdfs:range owl:Thing .",
      ":q a owl:ObjectProperty; rdfs:range xsd:string .",
      ":p rdfs:subPropertyOf :q .",
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(ontology, OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM);
      expectAxiomCount(ontology, OWLObjectKind.SUB_DATA_PROPERTY_AXIOM, 0);
    }
  });

  it.each([true, false])(
    "consumes Java functional annotations once (annotations=%s)",
    async (loadAnnotationAxioms) => {
      const reifier = (note) =>
        `[] a owl:Axiom; owl:annotatedSource :q; owl:annotatedProperty rdf:type; owl:annotatedTarget owl:FunctionalProperty; rdfs:comment "${note}" .`;
      for (const body of inOrders(
        ":q a owl:FunctionalProperty; rdfs:range owl:Thing, xsd:string .",
        reifier("one"),
        reifier("two"),
      )) {
        const { ontology } = await loadProperties(javaProfile, body, {
          loadAnnotationAxioms,
        });
        const objects = [
          ...ontology.getAxiomsByType(
            OWLObjectKind.FUNCTIONAL_OBJECT_PROPERTY_AXIOM,
          ),
        ];
        expect(objects.map((a) => a.annotations.length)).toEqual([1, 1]);
        expect([
          ...ontology.getAxiomsByType(
            OWLObjectKind.FUNCTIONAL_DATA_PROPERTY_AXIOM,
          ),
        ]).toMatchObject([{ annotations: [] }]);
      }
    },
  );

  it.each([
    [
      ":h owl:propertyChainAxiom (_:i :o) .",
      OWLObjectKind.SUB_PROPERTY_CHAIN_AXIOM,
    ],
    [
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty _:i; owl:someValuesFrom :D ] .",
      OWLObjectKind.SUBCLASS_OF_AXIOM,
    ],
    [
      "[] a owl:AllDisjointProperties; owl:members (_:i :x :y) .",
      OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM,
    ],
    [":h rdfs:subPropertyOf _:i .", OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM],
  ])(
    "leaves a Java inverse expression to its owner in %s",
    async (owner, kind) => {
      for (const body of inOrders(
        "_:i owl:inverseOf :p . [] a owl:AllDisjointProperties; owl:members (:q _:i :b) .",
        owner,
      )) {
        const { ontology } = await loadProperties(javaProfile, body);
        expectAxiomCount(ontology, kind);
        expectAxiomCount(
          ontology,
          OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM,
        );
        expectAxiomCount(
          ontology,
          OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM,
          0,
        );
      }
    },
  );

  it("retains a Java inverse when a key only reads its identifier", async () => {
    const { ontology } = await loadProperties(
      javaProfile,
      "_:i owl:inverseOf :p . [] a owl:AllDisjointProperties; owl:members (:q _:i :b) . :C owl:hasKey (_:i) .",
    );
    const [key] = ontology.getAxiomsByType(OWLObjectKind.HAS_KEY_AXIOM);
    expect(key.objectProperties[0].iri.value).toBe("_:genid-nodeid-_:i");
    expectAxiomCount(ontology, OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM);
  });

  it.each([
    ["inverse", "inverse"],
    ["xgenid42genid", "x42"],
  ])(
    "normalizes the RDF/XML nodeID %s in a Java data list",
    async (nodeID, expected) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: javaProfile,
      });
      const { ontology } = await manager.loadOntologyGraphFromOntologyDocument(
        new StringDocumentSource(
          `<rdf:RDF xmlns:rdf="${RDF}" xmlns:owl="${OWL}">
        <owl:Ontology rdf:about="urn:root"/>
        <owl:AllDisjointProperties><owl:members rdf:parseType="Collection">
          <rdf:Description rdf:about="urn:q"/>
          <rdf:Description rdf:nodeID="${nodeID}"><owl:inverseOf rdf:resource="urn:p"/></rdf:Description>
          <rdf:Description rdf:about="urn:b"/>
        </owl:members></owl:AllDisjointProperties>
      </rdf:RDF>`,
          { format: "rdfxml" },
        ),
        { parsingMode: "compatible" },
      );
      const [axiom] = ontology.getAxiomsByType(
        OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM,
      );
      expect(axiom.properties.map((property) => property.iri.value)).toContain(
        "_:genid-nodeid-" + expected,
      );
      expectAxiomCount(ontology, OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM);
    },
  );

  it("respects an explicit Java rdfs:Resource datatype witness", async () => {
    for (const body of inOrders(
      "rdfs:Resource a rdfs:Datatype .",
      ":q rdfs:range rdfs:Resource .",
      ':s :q "v" .',
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM);
      expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM);
    }
  });

  it("reports Java property reuse for conflicting named data-list members", async () => {
    const { diagnostics } = await loadProperties(
      javaProfile,
      ":q a owl:DatatypeProperty . :p a owl:ObjectProperty . :b a owl:AnnotationProperty . [] a owl:AllDisjointProperties; owl:members (:q :p :b) .",
      { collectWarnings: true },
    );
    expect(diagnostics).toEqual(
      expect.arrayContaining(
        [
          ["p", "object"],
          ["b", "annotation"],
        ].map(([name, category]) =>
          expect.objectContaining({
            code: "RDF_PROPERTY_CATEGORY_REUSE",
            iri: EX + name,
            existingCategories: [category],
            requestedCategory: "data",
          }),
        ),
      ),
    );
  });

  it("uses a literal restriction alongside a local Java object range", async () => {
    for (const body of inOrders(
      ":q rdfs:range :D .",
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:hasValue 123 ] .",
      ':s :q :o, "note" .',
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(ontology, OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM);
      expectAxiomCount(ontology, OWLObjectKind.OBJECT_PROPERTY_ASSERTION_AXIOM);
      expectAxiomCount(ontology, OWLObjectKind.ANNOTATION_ASSERTION_AXIOM);
      const [sub] = ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM);
      expect(sub.superClass.kind).toBe("OWLDataHasValue");
    }
  });

  it.each([true, false])(
    "retains a Java authored annotation role despite a datatype range (annotations=%s)",
    async (loadAnnotationAxioms) => {
      for (const body of inOrders(
        ":q a owl:AnnotationProperty, owl:ObjectProperty .",
        directRange,
        ':s :q "foo", :o .',
      )) {
        const { ontology } = await loadProperties(javaProfile, body, {
          loadAnnotationAxioms,
        });
        expectAxiomCount(
          ontology,
          OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
          Number(loadAnnotationAxioms),
        );
        expectAxiomCount(
          ontology,
          OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM,
          0,
        );
        expectAxiomCount(
          ontology,
          OWLObjectKind.OBJECT_PROPERTY_ASSERTION_AXIOM,
        );
      }
    },
  );

  it("intersects both inferred Java superproperty roles before selecting a fallback", async () => {
    for (const body of inOrders(
      ":q rdfs:range owl:Thing, xsd:string .",
      ":p rdfs:range xsd:string; rdfs:subPropertyOf :q .",
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(ontology, OWLObjectKind.SUB_DATA_PROPERTY_AXIOM);
      expectAxiomCount(ontology, OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM, 0);
    }
  });

  it.each([
    ":C . :C a owl:Class",
    "[ a owl:Class; owl:complementOf :C ]",
    "[ owl:complementOf :C ]",
  ])(
    "keeps the Java equivalence chosen with class operand %s",
    async (term) => {
      for (const body of inOrders(
        `:D owl:equivalentClass ${term} .`,
        ":Base a rdfs:Datatype; owl:equivalentClass :D .",
      )) {
        const { ontology } = await loadProperties(javaProfile, body);
        const classes = [
          ...ontology.getAxiomsByType(OWLObjectKind.EQUIVALENT_CLASSES_AXIOM),
        ];
        if (body.startsWith(":Base") && term.startsWith(":C")) {
          expectAxiomCount(
            ontology,
            OWLObjectKind.DATATYPE_DEFINITION_AXIOM,
            2,
          );
          expect(classes).toHaveLength(0);
          continue;
        }
        const kind = term.startsWith("[")
          ? "OWLObjectComplementOf"
          : "OWLClass";
        expect(
          classes.some(
            (axiom) =>
              axiom.classExpressions.some(
                (value) => value.iri?.value === EX + "D",
              ) &&
              axiom.classExpressions.some(
                (value) => value.kind === kind && value.iri?.value !== EX + "D",
              ),
          ),
        ).toBe(true);
      }
    },
  );

  it.each(["someValuesFrom", "allValuesFrom"])(
    "constructs an object filler from the selected Java range role for %s",
    async (quantifier) => {
      for (const body of inOrders(
        directRange,
        `:C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:${quantifier} xsd:gMonthDay ] .`,
      )) {
        const { ontology } = await loadProperties(javaProfile, body);
        const [sub] = ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM);
        expect(sub.superClass.filler).toMatchObject({
          kind: "OWLClass",
          iri: { value: XSD + "gMonthDay" },
        });
      }
    },
  );

  it.each(["equivalentProperty", "propertyDisjointWith"])(
    "uses a resolved class range when intersecting Java %s",
    async (predicate) => {
      for (const body of inOrders(
        ":D a owl:Class, rdfs:Datatype .",
        ":q a owl:ObjectProperty; rdfs:range :D .",
        `:p a owl:DatatypeProperty; owl:${predicate} :q .`,
      )) {
        const { ontology } = await loadProperties(javaProfile, body);
        expectAxiomCount(ontology, OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM);
        expect(ontology.getAxiomCount()).toBe(5);
      }
    },
  );

  it("retains both Java functional axioms with independently witnessed roles", async () => {
    for (const body of inOrders(
      ":q a owl:FunctionalProperty .",
      ":q rdfs:range owl:Thing, xsd:string .",
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(
        ontology,
        OWLObjectKind.FUNCTIONAL_OBJECT_PROPERTY_AXIOM,
      );
      expectAxiomCount(ontology, OWLObjectKind.FUNCTIONAL_DATA_PROPERTY_AXIOM);
      expect(ontology.getAxiomCount()).toBe(4);
    }
  });

  it.each([false, true])(
    "keeps a Java inverse operand and its local data-list identity (named blank=%s)",
    async (named) => {
      const body = `${named ? "_:inverse owl:inverseOf :p ." : ""} [] a owl:AllDisjointProperties; owl:members (:q ${named ? "_:inverse" : "[ owl:inverseOf :p ]"} :b) .`;
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(ontology, OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM);
      const [axiom] = ontology.getAxiomsByType(
        OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM,
      );
      expect(axiom.properties.map((property) => property.iri.value)).toEqual(
        expect.arrayContaining([
          EX + "q",
          EX + "b",
          named
            ? "_:genid-nodeid-_:inverse"
            : expect.stringMatching(/^_:genid/u),
        ]),
      );
      expect(ontology.getAxiomCount()).toBe(2);
    },
  );

  it("does not export a Java disjoint-list data fallback to negative object assertions", async () => {
    for (const body of inOrders(
      "[] a owl:AllDisjointProperties; owl:members (:q :p :b) .",
      "[] a owl:NegativePropertyAssertion; owl:sourceIndividual :s; owl:assertionProperty :q; owl:targetIndividual :v .",
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(ontology, OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM);
      expectAxiomCount(
        ontology,
        OWLObjectKind.NEGATIVE_OBJECT_PROPERTY_ASSERTION_AXIOM,
      );
      expect(ontology.getAxiomCount()).toBe(2);
    }
  });

  it.each(["owl:sameAs", "owl:differentFrom"])(
    "keeps Java identity dispatch for %s with a data declaration",
    async (predicate) => {
      for (const loadAnnotationAxioms of [true, false]) {
        for (const body of inOrders(
          `${predicate} a owl:DatatypeProperty .`,
          `:s ${predicate} :o .`,
        )) {
          const { ontology } = await loadProperties(javaProfile, body, {
            loadAnnotationAxioms,
          });
          expectAxiomCount(
            ontology,
            predicate === "owl:sameAs"
              ? OWLObjectKind.SAME_INDIVIDUAL_AXIOM
              : OWLObjectKind.DIFFERENT_INDIVIDUALS_AXIOM,
          );
          expect(ontology.getAxiomCount()).toBe(2);
        }
      }
    },
  );

  it("uses both Java logical roles when an inverse and a datatype range coexist", async () => {
    for (const body of inOrders(
      directRange,
      ":q owl:inverseOf :p .",
      ':s :q :o, "foo" .',
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      for (const kind of [
        "OWLInverseObjectPropertiesAxiom",
        "OWLDataPropertyRangeAxiom",
        "OWLObjectPropertyAssertionAxiom",
        "OWLDataPropertyAssertionAxiom",
      ])
        expectAxiomCount(ontology, kind);
      expect(ontology.getAxiomCount()).toBe(4);
    }
  });

  it.each([":C, xsd:string", "xsd:string, :C"])(
    "keeps a declared class range alongside a datatype range (%s)",
    async (ranges) => {
      const { ontology } = await loadProperties(
        javaProfile,
        `:C a owl:Class . :q rdfs:range ${ranges} . :s :q :o, "foo" .`,
      );
      for (const kind of [
        "OWLObjectPropertyRangeAxiom",
        "OWLDataPropertyRangeAxiom",
        "OWLObjectPropertyAssertionAxiom",
        "OWLDataPropertyAssertionAxiom",
      ])
        expectAxiomCount(ontology, kind);
    },
  );

  it.each([true, false])(
    "keeps a direct datatype witness local with annotation loading set to %s",
    async (loadAnnotationAxioms) => {
      for (const body of inOrders(
        directRange,
        ":q rdfs:subPropertyOf :super .",
        ':s :super "foo" .',
      )) {
        const { ontology } = await loadProperties(javaProfile, body, {
          loadAnnotationAxioms,
        });
        expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM);
        expectAxiomCount(
          ontology,
          OWLObjectKind.SUB_ANNOTATION_PROPERTY_AXIOM,
          Number(loadAnnotationAxioms),
        );
        expectAxiomCount(
          ontology,
          OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
          Number(loadAnnotationAxioms),
        );
        expect(ontology.getAxiomCount()).toBe(loadAnnotationAxioms ? 3 : 1);
      }
    },
  );

  it.each([
    ["owl:hasSelf true", "OWLObjectHasSelf"],
    ["owl:hasValue :v", "OWLObjectHasValue"],
    ["owl:someValuesFrom :D", "OWLObjectSomeValuesFrom"],
    ["owl:someValuesFrom xsd:string", "OWLDataSomeValuesFrom"],
  ])(
    "keeps Java range evidence local while decoding %s",
    async (restriction, kind) => {
      for (const body of inOrders(
        directRange,
        `:C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; ${restriction} ] .`,
      )) {
        const { ontology } = await loadProperties(javaProfile, body);
        expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM);
        const [axiom] = ontology.getAxiomsByType(
          OWLObjectKind.SUBCLASS_OF_AXIOM,
        );
        expect(axiom.superClass.kind).toBe(kind);
      }
    },
  );

  it("uses an object-only Java chain without erasing its member's datatype range", async () => {
    for (const body of inOrders(
      directRange,
      ":a owl:propertyChainAxiom (:q :b) .",
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      expectAxiomCount(ontology, OWLObjectKind.SUB_PROPERTY_CHAIN_AXIOM);
      expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM);
    }
  });

  it("uses the Java self expression locally without changing an explicit datatype declaration", async () => {
    for (const body of inOrders(
      ":q a owl:DatatypeProperty; rdfs:range xsd:string .",
      ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:hasSelf true ] .",
    )) {
      const { ontology } = await loadProperties(javaProfile, body);
      const [axiom] = ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM);
      expect(axiom.superClass.kind).toBe("OWLObjectHasSelf");
      const [declaration] = ontology.getAxiomsByType(
        OWLObjectKind.DECLARATION_AXIOM,
      );
      expect(declaration.entity.kind).toBe(OWLObjectKind.DATA_PROPERTY);
      expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM);
    }
  });

  it.each([
    ":q owl:propertyDisjointWith :p .",
    ":p owl:propertyDisjointWith :q .",
  ])(
    "leaves a Java disjoint link with incompatible roles unparsed (%s)",
    async (link) => {
      const { ontology, manager } = await loadProperties(
        javaProfile,
        `${directRange} :p a owl:ObjectProperty . ${link}`,
      );
      expect(ontology.getAxiomCount()).toBe(2);
      expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM);
      const remaining = manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples();
      expect(remaining.map((quad) => quad.predicate.value)).toContain(
        OWL + "propertyDisjointWith",
      );
    },
  );

  it.each(["equivalentProperty", "propertyDisjointWith"])(
    "intersects an inferred object role and datatype range for owl:%s",
    async (predicate) => {
      const kinds =
        predicate === "equivalentProperty"
          ? [
              OWLObjectKind.EQUIVALENT_DATA_PROPERTIES_AXIOM,
              OWLObjectKind.EQUIVALENT_OBJECT_PROPERTIES_AXIOM,
            ]
          : [
              OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM,
              OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM,
            ];
      for (const link of [
        `:p owl:${predicate} :q .`,
        `:q owl:${predicate} :p .`,
      ]) {
        const { ontology } = await loadProperties(
          javaProfile,
          `:p a owl:ObjectProperty, owl:DatatypeProperty . :q a owl:TransitiveProperty . ${directRange} ${link}`,
        );
        for (const kind of kinds) expectAxiomCount(ontology, kind);
      }
    },
  );

  it("chooses Java n-ary roles from the original list head independently of earlier lists", async () => {
    for (const lists of inOrders(
      "[] a owl:AllDisjointProperties; owl:members (:q :x :y) .",
      "[] a owl:AllDisjointProperties; owl:members (:x :u :v) .",
    )) {
      const { ontology } = await loadProperties(
        javaProfile,
        directRange + lists,
      );
      expectAxiomCount(
        ontology,
        OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM,
        2,
      );
      expectAxiomCount(
        ontology,
        OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM,
        0,
      );
    }
  });

  it.each([
    ":i a :D .",
    ":D owl:disjointWith :A .",
    ":A owl:disjointWith :D .",
  ])(
    "keeps class use before sibling datatype sharing for %s",
    async (position) => {
      for (const body of inOrders(
        ":p a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range :D, rdfs:Literal .",
        position,
        ":C rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :D ] .",
      )) {
        const { ontology } = await loadProperties(javaProfile, body);
        const [range] = ontology.getAxiomsByType(
          OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM,
        );
        expect(range.range.iri.value).toBe(EX + "D");
        const [axiom] = ontology.getAxiomsByType(
          OWLObjectKind.SUBCLASS_OF_AXIOM,
        );
        expect(axiom.superClass.kind).toBe("OWLObjectSomeValuesFrom");
      }
    },
  );

  it.each([
    ":Base a rdfs:Datatype; owl:equivalentClass :D .",
    ":Base a rdfs:Datatype . :D owl:equivalentClass :Base .",
    ":Base a rdfs:Datatype; owl:equivalentClass :Mid . :Mid owl:equivalentClass :D .",
    ":Base a rdfs:Datatype; owl:datatypeComplementOf :D .",
  ])(
    "uses a grounded datatype operand for a Java range (%s)",
    async (witness) => {
      for (const body of inOrders(
        ":d a owl:DatatypeProperty; rdfs:range :D .",
        witness,
      )) {
        const { ontology } = await loadProperties(javaProfile, body);
        const [range] = ontology.getAxiomsByType(
          OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM,
        );
        expect(range.range.iri.value).toBe(EX + "D");
        expectAxiomCount(
          ontology,
          OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM,
          0,
        );
      }
    },
  );
  const pluralRange = `:p a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range [
      a owl:Restriction; owl:onProperties (:d :e); owl:someValuesFrom xsd:string
    ] . :d a owl:DatatypeProperty . :e a owl:DatatypeProperty .`;
  const sharedRange =
    ":p a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range :D, rdfs:Literal .";

  it("uses the shared Java datatype range for the declared object property in either order", async () => {
    const q = ":q a owl:ObjectProperty; rdfs:range :D .";
    for (const body of inOrders(sharedRange, q)) {
      const result = await loadProperties(javaProfile, body + " ");
      expectJavaRanges(
        result,
        [
          decl(op("p")),
          decl(dp("p")),
          decl(op("q")),
          ax("DataPropertyRange", dp("p"), datatype(EX + "D")),
          ax("DataPropertyRange", dp("p"), datatype(RDFS + "Literal")),
          ax("DataPropertyRange", dp("q"), datatype(EX + "D")),
        ],
        [punned("data")],
      );
    }
  });

  it.each([
    ["", "DatatypeProperty", ["p", "q"]],
    [":D a owl:Class .", "DatatypeProperty", []],
    [":D a owl:Class, rdfs:Datatype .", "DatatypeProperty", ["q"]],
    [":D a rdfs:Datatype .", "ObjectProperty", ["p", "q"]],
  ])(
    "fixes shared named range roles before either property is read (%s, %s)",
    async (declaration, role, data) => {
      const q = `:q a owl:${role}; rdfs:range :D .`;
      for (const body of [sharedRange + " " + q, q + " " + sharedRange]) {
        const { ontology, resolution } = await loadProperties(
          javaProfile,
          body + " " + declaration,
        );
        expect(resolution.resolvedCategory).toBe("data");
        for (const [kind, names] of [
          [
            OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM,
            ["p", "q"].filter((name) => !data.includes(name)),
          ],
          [OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM, data],
        ]) {
          const ranges = [...ontology.getAxiomsByType(kind)].filter(
            (a) => a.range.iri.value === EX + "D",
          );
          expect(ranges.map((a) => a.property.iri.value).sort()).toEqual(
            names.map((name) => EX + name),
          );
        }
      }
    },
  );

  it.each([
    ["owl:real", OWL + "real"],
    ["owl:rational", OWL + "rational"],
    ["rdf:PlainLiteral", RDF + "PlainLiteral"],
    [":D", EX + "D"],
  ])("keeps known Java datatypes in a mixed range (%s)", async (range, iri) => {
    const { ontology } = await loadProperties(
      javaProfile,
      sharedRange.replace(":D,", range + ",") +
        (range === ":D" ? " :D a owl:DataRange ." : ""),
    );
    expect(
      [...ontology.getAxiomsByType(OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM)]
        .map((a) => a.range.iri.value)
        .sort(),
    ).toEqual([iri, RDFS + "Literal"].sort());
  });

  const pair = ":p a owl:ObjectProperty, owl:DatatypeProperty .";
  it.each([
    [
      ":d a owl:DatatypeProperty . :W a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :d; owl:minQualifiedCardinality 1; owl:onDataRange :D ] .",
      true,
    ],
    [
      ":o a owl:ObjectProperty . :W a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :o; owl:minQualifiedCardinality 1; owl:onClass :D ] .",
      false,
    ],
    [":D rdfs:subClassOf :E .", false],
    [":E rdfs:subClassOf :D .", false],
    [":D a owl:Class, rdfs:Datatype .", false],
  ])(
    "selects quantified roles from authored uses in either order (%#)",
    async (evidence, data) => {
      for (const quantifier of ["someValuesFrom", "allValuesFrom"]) {
        const use = `:C a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:${quantifier} :D ] .`;
        for (const body of [use + " " + evidence, evidence + " " + use]) {
          const { ontology } = await loadProperties(
            javaProfile,
            (data ? pair : sharedRange) + " " + body,
          );
          const axiom = [
            ...ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM),
          ].find((a) => a.subClass.iri.value === EX + "C");
          expect(
            axiom.superClass.property?.kind ??
              axiom.superClass.properties[0].kind,
          ).toBe(
            data ? OWLObjectKind.DATA_PROPERTY : OWLObjectKind.OBJECT_PROPERTY,
          );
          expect(axiom.superClass.filler.iri.value).toBe(EX + "D");
        }
      }
    },
  );

  it("recognizes a nested restriction as a class before decoding either blank node", async () => {
    const outer =
      "_:outer a owl:Restriction; owl:onProperty :p; owl:someValuesFrom _:inner .";
    const inner =
      "_:inner a owl:Restriction; owl:onProperty :q; owl:hasValue 42 .";
    for (const order of [outer + " " + inner, inner + " " + outer]) {
      const { ontology } = await loadProperties(
        javaProfile,
        `${pair} :p rdfs:range rdfs:Literal . :q a owl:DatatypeProperty . ${order} :C a owl:Class; rdfs:subClassOf _:outer .`,
      );
      expect([
        ...ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM),
      ]).toMatchObject([
        {
          superClass: {
            kind: OWLObjectKind.OBJECT_SOME_VALUES_FROM,
            filler: { kind: OWLObjectKind.DATA_HAS_VALUE },
          },
        },
      ]);
    }
  });

  it.each([
    ["gMonthDay", false],
    ["gMonthYear", true],
    ["unrecognized", false],
    ["string", true],
  ])("uses Java's finite XSD vocabulary for xsd:%s", async (name, data) => {
    const { ontology } = await loadProperties(
      javaProfile,
      `${pair} :p rdfs:range rdfs:Literal . :C a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom xsd:${name} ] .
      :q a rdf:Property; rdfs:range xsd:${name}; rdfs:subPropertyOf :o . :o a owl:ObjectProperty . :s :q "book" .`,
    );
    expect(
      [...ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM)][0]
        .superClass.kind,
    ).toBe(
      data
        ? OWLObjectKind.DATA_SOME_VALUES_FROM
        : OWLObjectKind.OBJECT_SOME_VALUES_FROM,
    );
    expectAxiomCount(
      ontology,
      OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM,
      Number(data),
    );
    expectAxiomCount(
      ontology,
      OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
      Number(!data),
    );
  });

  it.each([true, false])(
    "retains Java annotation fallback for incompatible values and inherited annotation roles (%s)",
    async (loadAnnotationAxioms) => {
      for (const [text, annotations] of [
        [":q a rdf:Property; rdfs:range owl:real . :s :q :o .", 1],
        [
          ':q a rdf:Property; rdfs:subPropertyOf rdfs:label; rdfs:range xsd:string . :s :q "hello" .',
          1,
        ],
        [':q owl:inverseOf "foo" . :s :q :o .', 2],
      ]) {
        const { ontology } = await loadProperties(javaProfile, text, {
          loadAnnotationAxioms,
        });
        expectAxiomCount(
          ontology,
          OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
          loadAnnotationAxioms ? annotations : 0,
        );
        expectAxiomCount(
          ontology,
          OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM,
          0,
        );
        expectAxiomCount(
          ontology,
          OWLObjectKind.OBJECT_PROPERTY_ASSERTION_AXIOM,
          0,
        );
        if (text.includes("owl:real"))
          expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM);
        if (text.includes("rdfs:label"))
          expectAxiomCount(
            ontology,
            OWLObjectKind.ANNOTATION_PROPERTY_RANGE_AXIOM,
            Number(loadAnnotationAxioms),
          );
      }
    },
  );

  it("shares datatype evidence only from a real range witness", async () => {
    const { ontology } = await loadProperties(
      javaProfile,
      ":q a rdf:Property; rdfs:range :D, rdfs:Literal .",
    );
    expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM, 2);
    const { ontology: other } = await loadProperties(
      javaProfile,
      ":d a owl:DatatypeProperty; rdfs:range :D . :o a owl:ObjectProperty; rdfs:range :D .",
    );
    expectAxiomCount(other, OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM, 2);
  });

  it.each(["equivalentProperty", "propertyDisjointWith"])(
    "uses direct endpoint evidence and assigns annotation groups once for owl:%s",
    async (predicate) => {
      const equivalent = predicate === "equivalentProperty";
      const data = equivalent
        ? OWLObjectKind.EQUIVALENT_DATA_PROPERTIES_AXIOM
        : OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM;
      const object = equivalent
        ? OWLObjectKind.EQUIVALENT_OBJECT_PROPERTIES_AXIOM
        : OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM;
      for (const link of [
        `:p owl:${predicate} :q .`,
        `:q owl:${predicate} :p .`,
      ]) {
        const { ontology } = await loadProperties(
          javaProfile,
          `${pair} ${link} :q rdfs:range xsd:string .`,
        );
        expectAxiomCount(ontology, data);
        expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM);
      }
      const notes = ["one", "two"]
        .map(
          (text) =>
            `[] a owl:Axiom; owl:annotatedSource :p; owl:annotatedProperty owl:${predicate}; owl:annotatedTarget :q; rdfs:comment "${text}" .`,
        )
        .join(" ");
      for (const loadAnnotationAxioms of [true, false]) {
        const { ontology } = await loadProperties(
          javaProfile,
          `${pair} :q a owl:ObjectProperty, owl:DatatypeProperty . :p owl:${predicate} :q . ${notes}`,
          { loadAnnotationAxioms },
        );
        const values = (kind) =>
          [...ontology.getAxiomsByType(kind)]
            .map((a) => a.annotations.map((note) => note.value.lexicalForm))
            .sort();
        expect(values(data)).toEqual([["one"], ["two"]]);
        expect(values(object)).toEqual(equivalent ? [["one"], ["two"]] : [[]]);
      }
    },
  );

  it.each(["owl:Thing", "rdfs:Literal"])(
    "uses the first disjoint list member for Java role selection with range %s",
    async (range) => {
      for (const [members, data] of [
        [":p :d :e", false],
        [":d :e :p", true],
      ]) {
        const { ontology } = await loadProperties(
          javaProfile,
          `${pair} :p rdfs:range ${range} . :d a owl:DatatypeProperty . :e a owl:DatatypeProperty . [] a owl:AllDisjointProperties; owl:members (${members}) .`,
        );
        expectAxiomCount(
          ontology,
          OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM,
          Number(data),
        );
        expectAxiomCount(
          ontology,
          OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM,
          Number(!data),
        );
      }
    },
  );

  it("uses imported datatype declarations as fixed range and restriction evidence", async () => {
    const { ontology } = await loadProperties(
      javaProfile,
      sharedRange +
        " :root owl:imports :types . :C a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :D ] .",
      {},
      {
        documentLoader: {
          load: () =>
            new StringDocumentSource(
              "Ontology(<https://example.com/types> Declaration(Datatype(<https://example.com/D>)))",
              {
                format: OWLDocumentFormats.FUNCTIONAL,
                documentIRI: EX + "types",
              },
            ),
        },
      },
    );
    expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM, 2);
    expect(
      [...ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM)][0]
        .superClass.kind,
    ).toBe(OWLObjectKind.DATA_SOME_VALUES_FROM);
  });

  it.each([true, false])(
    "retains Java annotation and resource roles on a three-role property (%s)",
    async (loadAnnotationAxioms) => {
      const { ontology } = await loadProperties(
        javaProfile,
        ':p a owl:AnnotationProperty, owl:DatatypeProperty, owl:ObjectProperty; rdfs:range owl:Thing . :s :p "book", :o .',
        { loadAnnotationAxioms },
      );
      expectAxiomCount(ontology, OWLObjectKind.OBJECT_PROPERTY_ASSERTION_AXIOM);
      expectAxiomCount(
        ontology,
        OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM,
        0,
      );
      expectAxiomCount(
        ontology,
        OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
        Number(loadAnnotationAxioms),
      );
    },
  );

  it("recovers a Java inverse target locally without retyping the target property", async () => {
    const { ontology } = await loadProperties(
      javaProfile,
      mixedProperty +
        ' :p owl:inverseOf :d . :d a owl:DatatypeProperty . :s :d "date" .',
    );
    expectAxiomCount(ontology, OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM);
    expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM);
    expectAxiomCount(
      ontology,
      OWLObjectKind.OBJECT_PROPERTY_ASSERTION_AXIOM,
      0,
    );
  });

  it.each([true, false])(
    "routes a literal inverse target to Java annotation recovery (%s)",
    async (loadAnnotationAxioms) => {
      const { ontology } = await loadProperties(
        javaProfile,
        mixedProperty + ' :p owl:inverseOf "foo" .',
        { loadAnnotationAxioms },
      );
      expectAxiomCount(
        ontology,
        OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM,
        0,
      );
      const annotations = [
        ...ontology.getAxiomsByType(OWLObjectKind.ANNOTATION_ASSERTION_AXIOM),
      ];
      expect(annotations).toHaveLength(Number(loadAnnotationAxioms));
      if (loadAnnotationAxioms)
        expect(annotations[0]).toMatchObject({
          property: { iri: { value: OWL + "inverseOf" } },
          value: { lexicalForm: "foo" },
        });
    },
  );

  it.each([
    ["someValuesFrom", OWLObjectKind.DATA_SOME_VALUES_FROM],
    ["allValuesFrom", OWLObjectKind.DATA_ALL_VALUES_FROM],
  ])(
    "uses the Java data role for a typed %s filler",
    async (quantifier, kind) => {
      for (const filler of ["xsd:string", "owl:real", ":D"]) {
        const { ontology, resolution } = await loadProperties(
          javaProfile,
          `${pluralRange} :C a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:${quantifier} ${filler} ] . :D a rdfs:Datatype .`,
        );
        expect(resolution.resolvedCategory).toBe("object");
        expect(
          [...ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM)][0]
            .superClass.kind,
        ).toBe(kind);
      }
    },
  );

  it.each([
    [
      "equivalentProperty",
      OWLObjectKind.EQUIVALENT_DATA_PROPERTIES_AXIOM,
      OWLObjectKind.EQUIVALENT_OBJECT_PROPERTIES_AXIOM,
    ],
    [
      "propertyDisjointWith",
      OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM,
      OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM,
    ],
  ])(
    "intersects both retained role sets symmetrically for owl:%s",
    async (predicate, data, object) => {
      for (const [name, body] of [
        ["d", pluralRange],
        ["o", pluralRange + " :o a owl:ObjectProperty ."],
        [
          "q",
          mixedProperty +
            " :q a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range owl:Thing .",
        ],
      ]) {
        for (const [left, right] of [
          ["p", name],
          [name, "p"],
        ]) {
          const { ontology } = await loadProperties(
            javaProfile,
            `${body} :${left} owl:${predicate} :${right} .`,
          );
          expectAxiomCount(ontology, data, Number(name !== "o"));
          expectAxiomCount(ontology, object, Number(name !== "d"));
        }
      }
    },
  );

  it("uses the common Java data role across a disjoint list", async () => {
    const { ontology } = await loadProperties(
      javaProfile,
      pluralRange + " [] a owl:AllDisjointProperties; owl:members (:d :e :p) .",
    );
    const [axiom] = ontology.getAxiomsByType(
      OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM,
    );
    expect(axiom.properties.map((p) => p.iri.value).sort()).toEqual([
      EX + "d",
      EX + "e",
      EX + "p",
    ]);
  });

  it("retains the data assertion and selects the Java subproperty role at its visit", async () => {
    const q =
      ':q a rdf:Property; rdfs:subPropertyOf :p; rdfs:range xsd:string . :s :q "hello" .';
    for (const [body, link] of [
      [q + " " + pluralRange, ax("SubDataPropertyOf", dp("q"), dp("p"))],
      [pluralRange + " " + q, ax("SubObjectPropertyOf", op("q"), op("p"))],
    ]) {
      const result = await loadProperties(javaProfile, body);
      expectJavaRanges(
        result,
        [
          decl(op("p")),
          decl(dp("p")),
          decl(dp("d")),
          decl(dp("e")),
          recoveredRange(),
          link,
          ax("DataPropertyRange", dp("q"), datatype(XSD + "string")),
          ax(
            "DataPropertyAssertion",
            dp("q"),
            entity("NamedIndividual", EX + "s"),
            ["OWLLiteral", "hello", "", datatype(XSD + "string")],
          ),
        ],
        [untyped("q", "data"), punned("object")],
        true,
      );
    }
  });

  it.each(["p", "q"])(
    "retains Java object domains with a self restriction on :%s",
    async (name) => {
      const { factory, ontology } = await loadProperties(
        "java-owlapi-5.5.1",
        `
      :p a rdf:Property; rdfs:domain :C; rdfs:range [
        a owl:Restriction; owl:onProperty :${name}; owl:hasSelf true
      ] .
    `,
      );
      const property = (value) =>
        factory.getOWLObjectProperty(IRI.create(EX + value));
      const domain = factory.getOWLClass(IRI.create(EX + "C"));
      expect(ontology.getAxiomCount()).toBe(2);
      expect(
        ontology.containsAxiom(
          factory.getOWLObjectPropertyDomainAxiom(property("p"), domain),
        ),
      ).toBe(true);
      expect(
        ontology.containsAxiom(
          factory.getOWLObjectPropertyRangeAxiom(
            property("p"),
            factory.getOWLObjectHasSelf(property(name)),
          ),
        ),
      ).toBe(true);
    },
  );

  it("retains the Java object domain when a blank range recovers an error class", async () => {
    const result = await loadProperties(
      "java-owlapi-5.5.1",
      `
      :p a rdf:Property; rdfs:domain :C; rdfs:range [ owl:onProperty :p ] .
    `,
    );
    expectJavaRanges(result, [
      recoveredRange(),
      ax("ObjectPropertyDomain", op("p"), entity("Class", EX + "C")),
    ]);
  });

  it("uses an anonymous class range to type a generic RDF property", async () => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(
        `
        @prefix : <${EX}> .
        @prefix rdf: <${RDF}> .
        @prefix rdfs: <${RDFS}> .
        @prefix owl: <${OWL}> .
        :p a rdf:Property; rdfs:range [ a owl:Class; owl:oneOf (:a :b) ] .
      `,
        { format: "turtle" },
      ),
      { parsingMode: "compatible" },
    );
    const factory = manager.getOWLDataFactory();
    const property = factory.getOWLObjectProperty(IRI.create(`${EX}p`));
    const individuals = ["a", "b"].map((name) =>
      factory.getOWLNamedIndividual(IRI.create(`${EX}${name}`)),
    );
    expect(
      ontology.containsAxiom(factory.getOWLDeclarationAxiom(property)),
    ).toBe(true);
    expect(
      ontology.containsAxiom(
        factory.getOWLObjectPropertyRangeAxiom(
          property,
          factory.getOWLObjectOneOf(individuals),
        ),
      ),
    ).toBe(true);
  });

  it.each(["normative-v1", "java-owlapi-5.5.1"])(
    "%s follows a blank inverse when recovering punned subproperty evidence",
    async (behaviorProfileId) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(
          `
          @prefix : <${EX}> .
          @prefix rdfs: <${RDFS}> .
          @prefix owl: <${OWL}> .
          :p a owl:DatatypeProperty, owl:ObjectProperty; rdfs:subPropertyOf _:inv .
          _:inv owl:inverseOf :other; rdfs:subPropertyOf :o .
          :o a owl:ObjectProperty .
        `,
          { format: "turtle" },
        ),
        { parsingMode: "compatible" },
      );
      const factory = manager.getOWLDataFactory();
      const property = (name) =>
        factory.getOWLObjectProperty(IRI.create(`${EX}${name}`));
      const inverse = factory.getOWLObjectInverseOf(property("other"));
      for (const expected of [
        factory.getOWLSubObjectPropertyOfAxiom(property("p"), inverse),
        factory.getOWLSubObjectPropertyOfAxiom(inverse, property("o")),
      ])
        expect(ontology.containsAxiom(expected)).toBe(true);
      expectAxiomCount(ontology, OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM, 2);
    },
  );

  it.each([undefined, "urn:catalog"])(
    "prefers the named ontology header over the same blank label with document IRI %s",
    async (documentIRI) => {
      const result = await new RdfToOwlTranslator().translate(
        datasetOf(
          declaration(bn("urn:catalog"), `${OWL}Ontology`),
          declaration(nn("urn:catalog"), `${OWL}Ontology`),
        ),
        {
          configuration: new OWLOntologyLoaderConfiguration({
            parsingMode: "compatible",
          }),
          documentIRI,
        },
      );
      expect(result.ontology.getOntologyID().ontologyIRI?.value).toBe(
        "urn:catalog",
      );
    },
  );

  it("uses code-point order for equal-length ontology headers", async () => {
    const result = await new RdfToOwlTranslator().translate(
      datasetOf(
        declaration(nn("urn:\u{10000}"), `${OWL}Ontology`),
        declaration(nn("urn:\ufdf0x"), `${OWL}Ontology`),
      ),
      {
        configuration: new OWLOntologyLoaderConfiguration({
          parsingMode: "compatible",
        }),
      },
    );
    expect(result.ontology.getOntologyID().ontologyIRI?.value).toBe(
      "urn:\ufdf0x",
    );
  });

  it.each([
    ["Datatype", "Class"],
    ["Class", "Datatype"],
  ])(
    "keeps datatype range evidence when RDFS declarations arrive as %s and %s",
    async (first, second) => {
      const manager = OWLManager.createOWLOntologyManager();
      const document = new StringDocumentSource(
        `
        @prefix : <https://example.com/> .
        @prefix rdf: <${RDF}> .
        @prefix rdfs: <${RDFS}> .
        :Format a rdfs:${first}, rdfs:${second} .
        :label a rdf:Property; rdfs:range :Format .
      `,
        { format: "turtle" },
      );
      const ontology = await manager.loadOntologyFromOntologyDocument(
        document,
        { parsingMode: "compatible" },
      );
      expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM);
      expectAxiomCount(ontology, OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM, 0);
    },
  );

  it.each(["normative-v1", "java-owlapi-5.5.1"])(
    "%s keeps a repeated acyclic inverse in an annotated disjoint-property set",
    async (behaviorProfileId) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      });
      const document = new StringDocumentSource(
        `
        @prefix : <https://example.com/> .
        @prefix owl: <${OWL}> .
        @prefix rdfs: <${RDFS}> .
        :parent a owl:ObjectProperty .
        :child a owl:ObjectProperty .
        _:inverse owl:inverseOf :parent .
        [] a owl:AllDisjointProperties;
          owl:members (_:inverse :child _:inverse);
          rdfs:comment "Relationship roles" .
      `,
        { format: "turtle" },
      );
      const ontology = await manager.loadOntologyFromOntologyDocument(
        document,
        { parsingMode: "compatible" },
      );
      const [axiom] = ontology.getAxiomsByType(
        OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM,
      );
      expect(axiom.properties.map(({ kind }) => kind)).toEqual(
        expect.arrayContaining([
          OWLObjectKind.OBJECT_PROPERTY,
          OWLObjectKind.OBJECT_INVERSE_OF,
        ]),
      );
      expect(axiom.properties).toHaveLength(2);
      expect(axiom.annotations).toMatchObject([
        {
          property: { iri: { value: `${RDFS}comment` } },
          value: { lexicalForm: "Relationship roles" },
        },
      ]);
    },
  );

  it("recovers the reified annotation on an anonymous subclass in the Java profile", async () => {
    const behaviorProfileId = "java-owlapi-5.5.1";
    const subclass = bn("subclass");
    const target = bn("asserted-target");
    const copy = bn("repeated-target");
    const property = nn(`${EX}p`);
    const first = nn(`${EX}A`);
    const second = nn(`${EX}B`);
    const restriction = (node, filler) => [
      declaration(node, `${OWL}Restriction`),
      q(node, nn(`${OWL}onProperty`), property),
      q(node, nn(`${OWL}someValuesFrom`), filler),
    ];
    const annotation = bn("axiom-annotation");
    const predicate = nn(`${RDFS}subClassOf`);
    const input = datasetOf(
      declaration(property, `${OWL}ObjectProperty`),
      declaration(first, `${OWL}Class`),
      declaration(second, `${OWL}Class`),
      restriction(subclass, first),
      restriction(target, second),
      restriction(copy, second),
      q(subclass, predicate, target),
      declaration(annotation, `${OWL}Axiom`),
      q(annotation, nn(`${OWL}annotatedSource`), subclass),
      q(annotation, nn(`${OWL}annotatedProperty`), predicate),
      q(annotation, nn(`${OWL}annotatedTarget`), copy),
      q(annotation, nn(`${RDFS}label`), literal("source evidence")),
    );
    const { ontology } = await new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory({ behaviorProfileId }),
    }).translate(input, {
      configuration: new OWLOntologyLoaderConfiguration({
        behaviorProfileId,
        parsingMode: "compatible",
      }),
    });
    const axioms = [
      ...ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM),
    ];
    expect(axioms).toHaveLength(1);
    expect(axioms[0].subClass.kind).toBe(OWLObjectKind.OBJECT_SOME_VALUES_FROM);
    expect(axioms[0].annotations.map(({ value }) => value.lexicalForm)).toEqual(
      ["source evidence"],
    );
  });

  it.each([
    ["java-owlapi-5.5.1", "compatible"],
    ["java-owlapi-5.5.1", "strict"],
    ["normative-v1", "compatible"],
    ["normative-v1", "strict"],
  ])(
    "loads independently annotated subproperty axioms in %s %s",
    async (behaviorProfileId, parsingMode) => {
      const expected = [
        ["first source", "first source detail"],
        ["second source"],
      ];
      const reifications = expected.map(
        (group) => `<owl:Axiom>
      <owl:annotatedSource rdf:resource="${EX}p"/>
      <owl:annotatedProperty rdf:resource="${RDFS}subPropertyOf"/>
      <owl:annotatedTarget rdf:resource="${EX}q"/>
      ${group.map((label) => `<rdfs:label>${label}</rdfs:label>`).join("")}
    </owl:Axiom>`,
      );
      const content = `<rdf:RDF xmlns:rdf="${RDF}" xmlns:rdfs="${RDFS}" xmlns:owl="${OWL}">
      <owl:Ontology rdf:about="${EX}ontology"/>
      <owl:ObjectProperty rdf:about="${EX}p">
        <rdfs:subPropertyOf rdf:resource="${EX}q"/>
        <owl:inverseOf rdf:resource="${EX}q"/>
      </owl:ObjectProperty>
      <owl:ObjectProperty rdf:about="${EX}q"/>
      ${reifications.join("\n")}
      <owl:Axiom>
        <owl:annotatedSource rdf:resource="${EX}p"/>
        <owl:annotatedProperty rdf:resource="${OWL}inverseOf"/>
        <owl:annotatedTarget rdf:resource="${EX}q"/>
        <rdfs:label>inverse source</rdfs:label>
      </owl:Axiom>
    </rdf:RDF>`;
      const load = (manager, text) =>
        manager.loadOntologyFromOntologyDocument(
          new StringDocumentSource(text, {
            contentType: "application/rdf+xml",
          }),
          { parsingMode },
        );
      const subpropertyAxioms = (ontology) => [
        ...ontology.getAxiomsByType(OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM),
      ];
      const labels = (axiom) =>
        axiom.annotations.map(({ value }) => value.lexicalForm).sort();
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      });
      const ontology = await load(manager, content);
      expect(subpropertyAxioms(ontology).map(labels).sort()).toEqual(expected);
      const inverseAxioms = [
        ...ontology.getAxiomsByType(
          OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM,
        ),
      ];
      expect(inverseAxioms.map(labels)).toEqual(
        behaviorProfileId === "normative-v1" ? [["inverse source"]] : [[]],
      );

      const target = new StringDocumentTarget();
      await manager.saveOntology(ontology, OWLDocumentFormats.RDF_XML, target);
      const reloaded = await load(
        OWLManager.createOWLOntologyManager({ behaviorProfileId }),
        target.toString(),
      );
      expect(subpropertyAxioms(reloaded).map(labels).sort()).toEqual(expected);

      const [first, second] = subpropertyAxioms(reloaded);
      expect(ontology.containsAxiom(first)).toBe(true);
      manager.removeAxiom(ontology, first);
      expect(ontology.containsAxiom(first)).toBe(false);
      expect(ontology.containsAxiom(second)).toBe(true);
    },
  );

  it.each([
    ["java-owlapi-5.5.1", "compatible", [["first source"], ["second source"]]],
    ["java-owlapi-5.5.1", "preserve", [["first source", "second source"]]],
    ["normative-v1", "compatible", [["first source"], ["second source"]]],
    ["normative-v1", "strict", [["first source"], ["second source"]]],
    ["normative-v1", "preserve", [["first source"], ["second source"]]],
  ])(
    "applies %s %s annotation assertion reification grouping",
    async (behaviorProfileId, parsingMode, expected) => {
      const subject = nn(`${EX}subject`);
      const property = nn(`${EX}definition`);
      const value = literal("One definition");
      const reification = (name, citation) => {
        const node = bn(name);
        return [
          declaration(node, `${OWL}Axiom`),
          q(node, nn(`${OWL}annotatedSource`), subject),
          q(node, nn(`${OWL}annotatedProperty`), property),
          q(node, nn(`${OWL}annotatedTarget`), value),
          q(node, nn(`${RDFS}label`), literal(citation)),
        ];
      };
      const input = datasetOf(
        declaration(subject, `${OWL}Class`),
        declaration(property, `${OWL}AnnotationProperty`),
        q(subject, property, value),
        reification("first-reification", "first source"),
        reification("second-reification", "second source"),
      );
      const translator = new RdfToOwlTranslator({
        dataFactory: new OWLDataFactory({ behaviorProfileId }),
      });
      const { ontology } = await translator.translate(input, {
        configuration: new OWLOntologyLoaderConfiguration({
          behaviorProfileId,
          parsingMode,
        }),
      });

      const axioms = [
        ...ontology.getAxiomsByType(OWLObjectKind.ANNOTATION_ASSERTION_AXIOM),
      ];
      expect(
        axioms
          .map(({ annotations }) =>
            annotations.map(({ value }) => value.lexicalForm).sort(),
          )
          .sort(),
      ).toEqual(expected);
    },
  );

  it.each(["strict", "compatible", "preserve"])(
    "round-trips distinct and co-located axiom annotations through normative RDF/XML in %s mode",
    async (parsingMode) => {
      const manager = () =>
        OWLManager.createOWLOntologyManager({
          behaviorProfileId: "normative-v1",
        });
      const functional = `Prefix(:=<${EX}>)
        Ontology(<${EX}round-trip>
          Declaration(Class(:Subject))
          Declaration(AnnotationProperty(:definition))
          AnnotationAssertion(Annotation(rdfs:label "first") :definition :Subject "separate")
          AnnotationAssertion(Annotation(rdfs:label "second") :definition :Subject "separate")
          AnnotationAssertion(Annotation(rdfs:label "first") Annotation(rdfs:label "second") :definition :Subject "together"))`;
      const writer = manager();
      const original = await writer.loadOntologyFromOntologyDocument(
        new StringDocumentSource(functional, {
          format: OWLDocumentFormats.FUNCTIONAL,
        }),
        { parsingMode },
      );
      const assertions = [
        ...original.getAxiomsByType(OWLObjectKind.ANNOTATION_ASSERTION_AXIOM),
      ];
      expect(
        assertions
          .map((a) => [
            a.value.lexicalForm,
            a.annotations.map((x) => x.value.lexicalForm).sort(),
          ])
          .sort(),
      ).toEqual([
        ["separate", ["first"]],
        ["separate", ["second"]],
        ["together", ["first", "second"]],
      ]);
      const output = new StringDocumentTarget();
      await writer.saveOntology(original, OWLDocumentFormats.RDF_XML, output);
      const reloaded = await manager().loadOntologyFromOntologyDocument(
        new StringDocumentSource(output.toString(), {
          format: OWLDocumentFormats.RDF_XML,
        }),
        { parsingMode },
      );
      expectAxiomCount(
        reloaded,
        OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
        assertions.length,
      );
      for (const axiom of assertions)
        expect(reloaded.containsAxiom(axiom)).toBe(true);
    },
  );

  it.each([
    [
      "java-owlapi-5.5.1",
      "ordinary RDF terms",
      [["defining chain"], ["second source"]],
    ],
    [
      "java-owlapi-5.5.1",
      "a foreign predicate identifier",
      [["defining chain"], ["second source"]],
    ],
    ["normative-v1", "ordinary RDF terms", [[]]],
  ])(
    "applies %s property-chain reification semantics with %s",
    async (behaviorProfileId, representation, expected) => {
      const first = nn(`${EX}first`);
      const second = nn(`${EX}second`);
      const superProperty = nn(`${EX}superProperty`);
      const propertyChain = nn(`${OWL}propertyChainAxiom`);
      const reifiedProperty = nn(propertyChain.value);
      const foreignPredicate = nn(`${EX}unrelated-property`);
      if (representation === "a foreign predicate identifier")
        reifiedProperty.id = foreignPredicate.value;
      const chain = rdfList("base-chain", [first, second]);
      const detached = rdfList("annotation-chain", [first, second]);
      const secondDetached = rdfList("second-annotation-chain", [
        first,
        second,
      ]);
      const reversed = rdfList("different-chain", [second, first]);
      const reification = (name, list, label) => {
        const node = bn(name);
        return [
          declaration(node, `${OWL}Axiom`),
          q(node, nn(`${OWL}annotatedSource`), superProperty),
          q(node, nn(`${OWL}annotatedProperty`), reifiedProperty),
          q(node, nn(`${OWL}annotatedTarget`), list.head),
          q(node, nn(`${RDFS}label`), literal(label)),
          ...list.quads,
        ];
      };
      const input = datasetOf(
        [first, second, superProperty].map((term) =>
          declaration(term, `${OWL}ObjectProperty`),
        ),
        q(superProperty, propertyChain, chain.head),
        chain.quads,
        reification("matching-reification", detached, "defining chain"),
        reification("second-reification", secondDetached, "second source"),
        reification("mismatching-reification", reversed, "different order"),
        ...(reifiedProperty.id === foreignPredicate.value
          ? [q(superProperty, foreignPredicate, detached.head)]
          : []),
      );
      const translator = new RdfToOwlTranslator({
        dataFactory: new OWLDataFactory({ behaviorProfileId }),
      });
      const { ontology } = await translator.translate(input, {
        configuration: new OWLOntologyLoaderConfiguration({
          behaviorProfileId,
          parsingMode: "compatible",
        }),
      });

      const axioms = [
        ...ontology.getAxiomsByType(OWLObjectKind.SUB_PROPERTY_CHAIN_AXIOM),
      ];
      expect(
        axioms
          .map(({ annotations }) =>
            annotations.map(({ value }) => value.lexicalForm).sort(),
          )
          .sort(),
      ).toEqual(expected);
    },
  );

  it("keeps annotations on their explicit property-chain triples in the Java profile", async () => {
    const members = [nn(`${EX}first`), nn(`${EX}second`)];
    const superProperty = nn(`${EX}superProperty`);
    const predicate = nn(`${OWL}propertyChainAxiom`);
    const source = datasetOf(
      [...members, superProperty].map((term) =>
        declaration(term, `${OWL}ObjectProperty`),
      ),
      ...["first source", "second source"].map((label, index) => {
        const list = rdfList(`chain-${index}`, members);
        const node = bn(`annotation-${index}`);
        return [
          q(superProperty, predicate, list.head),
          ...list.quads,
          declaration(node, `${OWL}Axiom`),
          q(node, nn(`${OWL}annotatedSource`), superProperty),
          q(node, nn(`${OWL}annotatedProperty`), predicate),
          q(node, nn(`${OWL}annotatedTarget`), list.head),
          q(node, nn(`${RDFS}label`), literal(label)),
        ];
      }),
    );
    const behaviorProfileId = "java-owlapi-5.5.1";
    const { ontology } = await new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory({ behaviorProfileId }),
    }).translate(source, {
      configuration: new OWLOntologyLoaderConfiguration({
        behaviorProfileId,
        parsingMode: "compatible",
      }),
    });
    expect(
      [...ontology.getAxiomsByType(OWLObjectKind.SUB_PROPERTY_CHAIN_AXIOM)]
        .map(({ annotations }) =>
          annotations.map(({ value }) => value.lexicalForm).sort(),
        )
        .sort(),
    ).toEqual([["first source"], ["second source"]]);
  });

  it("removes the redundant OWL 1 declaration and list types from strict input", async () => {
    const owlClass = nn(`${EX}LegacyClass`);
    const property = nn(`${EX}legacyProperty`);
    const allDifferent = bn("legacy-all-different");
    const members = rdfList("legacy-members", [nn(`${EX}a`), nn(`${EX}b`)]);
    const input = datasetOf(
      declaration(owlClass, `${OWL}Class`),
      declaration(owlClass, `${RDFS}Class`),
      declaration(property, `${OWL}ObjectProperty`),
      declaration(property, `${RDF}Property`),
      declaration(allDifferent, `${OWL}AllDifferent`),
      q(allDifferent, nn(`${OWL}members`), members.head),
      declaration(members.head, `${RDF}List`),
      members.quads,
    );

    const { context, ontology } = await new RdfToOwlTranslator().translate(
      input,
    );

    expect(context.diagnostics).toEqual([]);
    expectAxiomCount(ontology, OWLObjectKind.DECLARATION_AXIOM, 2);
    expectAxiomCount(ontology, OWLObjectKind.DIFFERENT_INDIVIDUALS_AXIOM);
    expectAxiomCount(ontology, OWLObjectKind.CLASS_ASSERTION_AXIOM, 0);
  });

  it("maps an OWL 1 ontology property to an annotation-property declaration", async () => {
    const property = nn(`${EX}legacyOntologyProperty`);
    const subject = nn(`${EX}subject`);
    const input = datasetOf(
      declaration(property, `${OWL}OntologyProperty`),
      q(subject, property, literal("value")),
    );

    const { ontology } = await new RdfToOwlTranslator().translate(input);
    const [declarationAxiom] = ontology.getAxiomsByType(
      OWLObjectKind.DECLARATION_AXIOM,
    );

    expect(declarationAxiom.entity).toMatchObject({
      iri: { value: property.value },
      kind: OWLObjectKind.ANNOTATION_PROPERTY,
    });
    expectAxiomCount(ontology, OWLObjectKind.ANNOTATION_ASSERTION_AXIOM);
  });

  it("maps deprecated class and property markers to boolean annotation assertions", async () => {
    const owlClass = nn(`${EX}DeprecatedClass`);
    const property = nn(`${EX}deprecatedProperty`);
    const input = datasetOf(
      declaration(owlClass, `${OWL}DeprecatedClass`),
      declaration(property, `${OWL}DeprecatedProperty`),
    );

    const { ontology } = await new RdfToOwlTranslator().translate(input);
    const assertions = [
      ...ontology.getAxiomsByType(OWLObjectKind.ANNOTATION_ASSERTION_AXIOM),
    ];

    expect(assertions).toHaveLength(2);
    expect(
      assertions.map(({ subject, value }) => ({
        lexicalForm: value.lexicalForm,
        subject: subject.value,
      })),
    ).toEqual([
      { lexicalForm: "true", subject: owlClass.value },
      { lexicalForm: "true", subject: property.value },
    ]);
  });

  it("infers the OWL 1 object-property declaration required by characteristic types", async () => {
    const property = nn(`${EX}symmetricProperty`);
    const domain = nn(`${EX}Domain`);
    const input = datasetOf(
      declaration(property, `${OWL}SymmetricProperty`),
      declaration(domain, `${OWL}Class`),
      q(property, nn(`${RDFS}domain`), domain),
      q(property, nn(`${RDFS}range`), domain),
    );

    const { ontology } = await new RdfToOwlTranslator().translate(input);

    expectAxiomCount(ontology, OWLObjectKind.SYMMETRIC_OBJECT_PROPERTY_AXIOM);
    expectAxiomCount(ontology, OWLObjectKind.OBJECT_PROPERTY_DOMAIN_AXIOM);
    expectAxiomCount(ontology, OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM);
    expect(
      [...ontology.getAxiomsByType(OWLObjectKind.DECLARATION_AXIOM)].some(
        ({ entity }) =>
          entity.kind === OWLObjectKind.OBJECT_PROPERTY &&
          entity.iri.value === property.value,
      ),
    ).toBe(true);
  });

  it("reconstructs binary and n-ary class axioms", async () => {
    const first = nn(`${EX}First`);
    const second = nn(`${EX}Second`);
    const third = nn(`${EX}Third`);
    const allDisjoint = bn("all-disjoint-classes");
    const disjointMembers = rdfList("disjoint-classes", [first, second, third]);
    const unionMembers = rdfList("disjoint-union", [second, third]);
    const input = datasetOf(
      declaration(first, `${OWL}Class`),
      declaration(second, `${OWL}Class`),
      declaration(third, `${OWL}Class`),
      q(first, nn(`${RDFS}subClassOf`), second),
      q(first, nn(`${OWL}equivalentClass`), third),
      q(second, nn(`${OWL}disjointWith`), third),
      declaration(allDisjoint, `${OWL}AllDisjointClasses`),
      q(allDisjoint, nn(`${OWL}members`), disjointMembers.head),
      disjointMembers.quads,
      q(first, nn(`${OWL}disjointUnionOf`), unionMembers.head),
      unionMembers.quads,
    );

    const { ontology } = await new RdfToOwlTranslator().translate(input);

    expectAxiomCount(ontology, OWLObjectKind.SUBCLASS_OF_AXIOM);
    expectAxiomCount(ontology, OWLObjectKind.EQUIVALENT_CLASSES_AXIOM);
    expectAxiomCount(ontology, OWLObjectKind.DISJOINT_CLASSES_AXIOM, 2);
    expectAxiomCount(ontology, OWLObjectKind.DISJOINT_UNION_AXIOM);
    const nary = [
      ...ontology.getAxiomsByType(OWLObjectKind.DISJOINT_CLASSES_AXIOM),
    ].find(({ classExpressions }) => classExpressions.length === 3);
    expect(nary.classExpressions.map(({ iri }) => iri.value)).toEqual([
      first.value,
      second.value,
      third.value,
    ]);
  });

  it("reconstructs the complete object-property axiom family", async () => {
    const first = nn(`${EX}firstObjectProperty`);
    const second = nn(`${EX}secondObjectProperty`);
    const third = nn(`${EX}thirdObjectProperty`);
    const domain = nn(`${EX}Domain`);
    const range = nn(`${EX}Range`);
    const chain = rdfList("object-chain", [first, third, first]);
    const allDisjoint = bn("all-disjoint-object-properties");
    const disjointMembers = rdfList("disjoint-object-properties", [
      first,
      second,
      third,
    ]);
    const input = datasetOf(
      declaration(first, `${OWL}ObjectProperty`),
      declaration(second, `${OWL}ObjectProperty`),
      declaration(third, `${OWL}ObjectProperty`),
      declaration(domain, `${OWL}Class`),
      declaration(range, `${OWL}Class`),
      q(first, nn(`${RDFS}subPropertyOf`), second),
      q(second, nn(`${OWL}propertyChainAxiom`), chain.head),
      chain.quads,
      q(first, nn(`${OWL}equivalentProperty`), second),
      q(first, nn(`${OWL}propertyDisjointWith`), third),
      declaration(allDisjoint, `${OWL}AllDisjointProperties`),
      q(allDisjoint, nn(`${OWL}members`), disjointMembers.head),
      disjointMembers.quads,
      q(first, nn(`${RDFS}domain`), domain),
      q(first, nn(`${RDFS}range`), range),
      q(first, nn(`${OWL}inverseOf`), second),
      declaration(first, `${OWL}FunctionalProperty`),
      declaration(first, `${OWL}InverseFunctionalProperty`),
      declaration(first, `${OWL}ReflexiveProperty`),
      declaration(first, `${OWL}IrreflexiveProperty`),
      declaration(first, `${OWL}SymmetricProperty`),
      declaration(first, `${OWL}AsymmetricProperty`),
      declaration(first, `${OWL}TransitiveProperty`),
    );

    const { ontology } = await new RdfToOwlTranslator().translate(input);
    const kinds = [
      OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM,
      OWLObjectKind.SUB_PROPERTY_CHAIN_AXIOM,
      OWLObjectKind.EQUIVALENT_OBJECT_PROPERTIES_AXIOM,
      OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM,
      OWLObjectKind.OBJECT_PROPERTY_DOMAIN_AXIOM,
      OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM,
      OWLObjectKind.INVERSE_OBJECT_PROPERTIES_AXIOM,
      OWLObjectKind.FUNCTIONAL_OBJECT_PROPERTY_AXIOM,
      OWLObjectKind.INVERSE_FUNCTIONAL_OBJECT_PROPERTY_AXIOM,
      OWLObjectKind.REFLEXIVE_OBJECT_PROPERTY_AXIOM,
      OWLObjectKind.IRREFLEXIVE_OBJECT_PROPERTY_AXIOM,
      OWLObjectKind.SYMMETRIC_OBJECT_PROPERTY_AXIOM,
      OWLObjectKind.ASYMMETRIC_OBJECT_PROPERTY_AXIOM,
      OWLObjectKind.TRANSITIVE_OBJECT_PROPERTY_AXIOM,
    ];
    for (const kind of kinds) {
      expectAxiomCount(
        ontology,
        kind,
        kind === OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM ? 2 : 1,
      );
    }
    const disjoint = [
      ...ontology.getAxiomsByType(
        OWLObjectKind.DISJOINT_OBJECT_PROPERTIES_AXIOM,
      ),
    ].find(({ properties }) => properties.length === 3);
    expect(disjoint.properties).toHaveLength(3);
    const [chainAxiom] = ontology.getAxiomsByType(
      OWLObjectKind.SUB_PROPERTY_CHAIN_AXIOM,
    );
    expect(chainAxiom.chain.map(({ iri }) => iri.value)).toEqual([
      first.value,
      third.value,
      first.value,
    ]);
  });

  it("reconstructs data-property, annotation-property, and datatype axioms", async () => {
    const first = nn(`${EX}firstDataProperty`);
    const second = nn(`${EX}secondDataProperty`);
    const third = nn(`${EX}thirdDataProperty`);
    const annotation = nn(`${EX}annotation`);
    const parentAnnotation = nn(`${EX}parentAnnotation`);
    const domain = nn(`${EX}Domain`);
    const datatype = nn(`${XSD}string`);
    const allDisjoint = bn("all-disjoint-data-properties");
    const members = rdfList("disjoint-data-properties", [first, second, third]);
    const input = datasetOf(
      declaration(first, `${OWL}DatatypeProperty`),
      declaration(second, `${OWL}DatatypeProperty`),
      declaration(third, `${OWL}DatatypeProperty`),
      declaration(annotation, `${OWL}AnnotationProperty`),
      declaration(parentAnnotation, `${OWL}AnnotationProperty`),
      declaration(domain, `${OWL}Class`),
      q(first, nn(`${RDFS}subPropertyOf`), second),
      q(first, nn(`${OWL}equivalentProperty`), second),
      q(first, nn(`${OWL}propertyDisjointWith`), third),
      declaration(allDisjoint, `${OWL}AllDisjointProperties`),
      q(allDisjoint, nn(`${OWL}members`), members.head),
      members.quads,
      q(first, nn(`${RDFS}domain`), domain),
      q(first, nn(`${RDFS}range`), datatype),
      declaration(first, `${OWL}FunctionalProperty`),
      q(annotation, nn(`${RDFS}subPropertyOf`), parentAnnotation),
      q(annotation, nn(`${RDFS}domain`), nn(`${EX}AnnotationDomain`)),
      q(annotation, nn(`${RDFS}range`), nn(`${EX}AnnotationRange`)),
    );

    const { ontology } = await new RdfToOwlTranslator().translate(input);
    const kinds = [
      OWLObjectKind.SUB_DATA_PROPERTY_AXIOM,
      OWLObjectKind.EQUIVALENT_DATA_PROPERTIES_AXIOM,
      OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM,
      OWLObjectKind.DATA_PROPERTY_DOMAIN_AXIOM,
      OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM,
      OWLObjectKind.FUNCTIONAL_DATA_PROPERTY_AXIOM,
      OWLObjectKind.SUB_ANNOTATION_PROPERTY_AXIOM,
      OWLObjectKind.ANNOTATION_PROPERTY_DOMAIN_AXIOM,
      OWLObjectKind.ANNOTATION_PROPERTY_RANGE_AXIOM,
    ];
    for (const kind of kinds) {
      expectAxiomCount(
        ontology,
        kind,
        kind === OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM ? 2 : 1,
      );
    }
    const disjoint = [
      ...ontology.getAxiomsByType(OWLObjectKind.DISJOINT_DATA_PROPERTIES_AXIOM),
    ].find(({ properties }) => properties.length === 3);
    expect(disjoint.properties).toHaveLength(3);
  });

  it("recovers an OWL Full data-property range encoded as a class only in compatible mode", async () => {
    const property = nn(`${EX}legacyDataProperty`);
    const range = bn("legacy-class-range");
    const rangeMember = nn(`${EX}LegacyBoolean`);
    const members = rdfList("legacy-class-range-members", [rangeMember]);
    const input = datasetOf(
      declaration(property, `${OWL}DatatypeProperty`),
      declaration(range, `${OWL}Class`),
      declaration(rangeMember, `${OWL}Class`),
      q(range, nn(`${OWL}unionOf`), members.head),
      members.quads,
      q(property, nn(`${RDFS}range`), range),
    );

    await expect(
      new RdfToOwlTranslator().translate(input),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });

    const { context, ontology } = await new RdfToOwlTranslator().translate(
      input,
      {
        configuration: { parsingMode: "compatible" },
      },
    );
    const [rangeAxiom] = ontology.getAxiomsByType(
      OWLObjectKind.OBJECT_PROPERTY_RANGE_AXIOM,
    );

    expectAxiomCount(ontology, OWLObjectKind.DATA_PROPERTY_RANGE_AXIOM, 0);
    expect(rangeAxiom).toMatchObject({
      property: { iri: { value: property.value } },
      range: { iri: { value: rangeMember.value } },
    });
    expect(context.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "RDF_OWL_FULL_DATA_PROPERTY_RANGE_AS_CLASS",
        property: property.value,
        severity: "warning",
      }),
    );
  });

  it("keeps lax super-property inference local to each compatible axiom", async () => {
    const objectProperty = nn(`${EX}objectChild`);
    const dataProperty = nn(`${EX}dataChild`);
    const sharedSuperProperty = nn(`${EX}sharedSuperProperty`);
    const secondObjectProperty = nn(`${EX}secondObjectChild`);
    const secondDataProperty = nn(`${EX}secondDataChild`);
    const secondSharedSuperProperty = nn(`${EX}secondSharedSuperProperty`);
    const input = datasetOf(
      declaration(objectProperty, `${OWL}ObjectProperty`),
      declaration(dataProperty, `${OWL}DatatypeProperty`),
      declaration(secondObjectProperty, `${OWL}ObjectProperty`),
      declaration(secondDataProperty, `${OWL}DatatypeProperty`),
      q(objectProperty, nn(`${RDFS}subPropertyOf`), sharedSuperProperty),
      q(dataProperty, nn(`${RDFS}subPropertyOf`), sharedSuperProperty),
      q(
        secondDataProperty,
        nn(`${RDFS}subPropertyOf`),
        secondSharedSuperProperty,
      ),
      q(
        secondObjectProperty,
        nn(`${RDFS}subPropertyOf`),
        secondSharedSuperProperty,
      ),
    );

    await expect(
      new RdfToOwlTranslator().translate(input),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });

    const { context, ontology } = await new RdfToOwlTranslator().translate(
      input,
      {
        configuration: { parsingMode: "compatible" },
      },
    );

    expectAxiomCount(ontology, OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM, 2);
    expectAxiomCount(ontology, OWLObjectKind.SUB_DATA_PROPERTY_AXIOM, 2);
    expect(context.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "RDF_PROPERTY_CATEGORY_REUSE",
          iri: sharedSuperProperty.value,
          requestedCategory: "data",
          severity: "warning",
        }),
        expect.objectContaining({
          code: "RDF_PROPERTY_CATEGORY_REUSE",
          iri: secondSharedSuperProperty.value,
          requestedCategory: "data",
          severity: "warning",
        }),
      ]),
    );
  });

  it("preserves annotation precedence when OWL Full reuses an annotation property", async () => {
    const objectProperty = nn(`${EX}objectChild`);
    const subject = nn(`${EX}Subject`);
    const label = nn(`${RDFS}label`);
    const input = datasetOf(
      declaration(objectProperty, `${OWL}ObjectProperty`),
      declaration(subject, `${OWL}Class`),
      q(objectProperty, nn(`${RDFS}subPropertyOf`), label),
      q(subject, label, literal("subject label", "en")),
    );

    await expect(
      new RdfToOwlTranslator().translate(input),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });

    const { context, ontology } = await new RdfToOwlTranslator().translate(
      input,
      {
        configuration: { parsingMode: "compatible" },
      },
    );

    // Precedence is preserved for the sub-property axiom too, not only for the
    // assertion. Building it would have defined OPE(rdfs:label) for an IRI that
    // already has AP(rdfs:label), which is the pairing the typing constraints
    // quoted in ADR 0005 forbid, and it drew `rdfs:label` as a property node of
    // its own in `schemaorg.owl`. The axiom-local reuse recovery still applies
    // to the evidenced `data` against `object` pair; it no longer manufactures
    // an object property out of an annotation property.
    expectAxiomCount(ontology, OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM, 0);
    expectAxiomCount(ontology, OWLObjectKind.ANNOTATION_ASSERTION_AXIOM);
    expectAxiomCount(
      ontology,
      OWLObjectKind.OBJECT_PROPERTY_ASSERTION_AXIOM,
      0,
    );
    expect(context.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "RDF_CROSS_CATEGORY_SUBPROPERTY",
        subProperty: objectProperty.value,
        superProperty: label.value,
        severity: "warning",
      }),
    );
  });

  it("reconstructs keys, positive assertions, negative assertions, and n-ary individual axioms", async () => {
    const owlClass = nn(`${EX}Person`);
    const objectProperty = nn(`${EX}knows`);
    const dataProperty = nn(`${EX}age`);
    const annotationProperty = nn(`${EX}note`);
    const first = nn(`${EX}first`);
    const second = nn(`${EX}second`);
    const third = bn("third-individual");
    const age = literal("42", nn(`${XSD}integer`));
    const keyProperties = rdfList("key-properties", [
      objectProperty,
      dataProperty,
    ]);
    const allDifferent = bn("all-different");
    const differentMembers = rdfList("different-individuals", [
      first,
      second,
      third,
    ]);
    const negativeObject = bn("negative-object");
    const negativeData = bn("negative-data");
    const input = datasetOf(
      declaration(owlClass, `${OWL}Class`),
      declaration(objectProperty, `${OWL}ObjectProperty`),
      declaration(dataProperty, `${OWL}DatatypeProperty`),
      declaration(annotationProperty, `${OWL}AnnotationProperty`),
      declaration(first, `${OWL}NamedIndividual`),
      declaration(second, `${OWL}NamedIndividual`),
      q(owlClass, nn(`${OWL}hasKey`), keyProperties.head),
      keyProperties.quads,
      q(first, nn(`${RDF}type`), owlClass),
      q(first, objectProperty, second),
      q(first, dataProperty, age),
      q(first, annotationProperty, literal("assertion annotation", "en")),
      q(first, nn(`${OWL}sameAs`), second),
      q(first, nn(`${OWL}differentFrom`), second),
      declaration(allDifferent, `${OWL}AllDifferent`),
      q(allDifferent, nn(`${OWL}distinctMembers`), differentMembers.head),
      differentMembers.quads,
      declaration(negativeObject, `${OWL}NegativePropertyAssertion`),
      q(negativeObject, nn(`${OWL}sourceIndividual`), first),
      q(negativeObject, nn(`${OWL}assertionProperty`), objectProperty),
      q(negativeObject, nn(`${OWL}targetIndividual`), second),
      declaration(negativeData, `${OWL}NegativePropertyAssertion`),
      q(negativeData, nn(`${OWL}sourceIndividual`), first),
      q(negativeData, nn(`${OWL}assertionProperty`), dataProperty),
      q(negativeData, nn(`${OWL}targetValue`), age),
    );

    const { ontology } = await new RdfToOwlTranslator().translate(input);
    const kinds = [
      OWLObjectKind.HAS_KEY_AXIOM,
      OWLObjectKind.CLASS_ASSERTION_AXIOM,
      OWLObjectKind.OBJECT_PROPERTY_ASSERTION_AXIOM,
      OWLObjectKind.DATA_PROPERTY_ASSERTION_AXIOM,
      OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
      OWLObjectKind.SAME_INDIVIDUAL_AXIOM,
      OWLObjectKind.NEGATIVE_OBJECT_PROPERTY_ASSERTION_AXIOM,
      OWLObjectKind.NEGATIVE_DATA_PROPERTY_ASSERTION_AXIOM,
    ];
    for (const kind of kinds) {
      expectAxiomCount(ontology, kind);
    }
    expectAxiomCount(ontology, OWLObjectKind.DIFFERENT_INDIVIDUALS_AXIOM, 2);
    const [key] = ontology.getAxiomsByType(OWLObjectKind.HAS_KEY_AXIOM);
    expect(key.objectProperties).toHaveLength(1);
    expect(key.dataProperties).toHaveLength(1);
    const naryDifferent = [
      ...ontology.getAxiomsByType(OWLObjectKind.DIFFERENT_INDIVIDUALS_AXIOM),
    ].find(({ individuals }) => individuals.length === 3);
    expect(naryDifferent.individuals).toHaveLength(3);
  });

  it("attaches reified annotations to the base axiom instead of publishing an unannotated duplicate", async () => {
    const first = nn(`${EX}First`);
    const second = nn(`${EX}Second`);
    const axiomNode = bn("annotated-axiom");
    const input = datasetOf(
      declaration(first, `${OWL}Class`),
      declaration(second, `${OWL}Class`),
      q(first, nn(`${RDFS}subClassOf`), second),
      declaration(axiomNode, `${OWL}Axiom`),
      q(axiomNode, nn(`${OWL}annotatedSource`), first),
      q(axiomNode, nn(`${OWL}annotatedProperty`), nn(`${RDFS}subClassOf`)),
      q(axiomNode, nn(`${OWL}annotatedTarget`), second),
      q(axiomNode, nn(`${RDFS}comment`), literal("reviewed", "en")),
    );

    const { ontology } = await new RdfToOwlTranslator().translate(input);
    const axioms = [
      ...ontology.getAxiomsByType(OWLObjectKind.SUBCLASS_OF_AXIOM),
    ];

    expect(axioms).toHaveLength(1);
    expect(axioms[0].annotations).toEqual([
      expect.objectContaining({
        property: expect.objectContaining({
          iri: expect.objectContaining({ value: `${RDFS}comment` }),
        }),
        value: expect.objectContaining({
          language: "en",
          lexicalForm: "reviewed",
        }),
      }),
    ]);
  });
});
