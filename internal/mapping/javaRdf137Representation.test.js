import { afterAll, expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
afterAll(() => jest.unstable_unmockModule(seam));
const { observeDirect } =
  await import("../../util/owlapi-reference/java-traversal-direct.mjs");
const { observeManager, traversalInventory } =
  await import("../../util/owlapi-reference/java-traversal-observation.mjs");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { createSourcePreservingDataFactory } =
  await import("../../model/owlDataFactory.js");
const { readSourceArity } = await import("../model/sourceArity.js");
const {
  IRI,
  OWLDataFactory,
  OWLDocumentFormats,
  OWLManager,
  StreamDocumentTarget,
  StringDocumentSource,
  StringDocumentTarget,
} = await import("../../index.js");
const java = {
  behaviorProfileId: "java-owlapi-5.5.1",
  parsingMode: "compatible",
};
const formats = [OWLDocumentFormats.TURTLE, OWLDocumentFormats.RDF_XML];

const xsd = "http://www.w3.org/2001/XMLSchema#";
const iri = (name) => ["IRI", name.includes(":") ? name : "urn:roles:" + name];
const entity = (kind, name) => ["OWL" + kind, iri(name)];
const cls = (name) => entity("Class", name);
const dataProperty = (name) => entity("DataProperty", name);
const declare = (value) => ["OWLDeclarationAxiom", value, []];
const equivalent = (owner, left, right) => [
  "OWLEquivalentClassesAxiom",
  [cls(owner), ["OWLObjectUnionOf", [cls(left), cls(right)]]],
  [],
];

function expectAxioms(actual, expected) {
  expect(actual).toHaveLength(expected.length);
  expect(actual).toEqual(expect.arrayContaining(expected));
}

async function check(id, text, expected) {
  const entries = traversalInventory([{ id, text, format: "turtle" }]).filter(
    ({ mode }) => mode === "compatible",
  );
  expect(entries).toHaveLength(4);
  for (const entry of entries)
    for (const observe of [observeDirect, observeManager]) {
      const row = await observe(entry);
      if (expected === null) {
        expect(row.failure).toMatchObject({
          syntaxError: true,
          code: "OWL_SYNTAX_ERROR",
          phase: "reconstruction",
        });
      } else {
        expect(row.failure).toBeNull();
        expectAxioms(row.axioms, expected);
        expect(row.unparsed).toEqual([]);
        expect(row.annotations).toEqual([]);
        expect(row.imports).toEqual([]);
      }
    }
}

// The inner data acquisition consumes the second generated head. Released
// native Turtle sees an exhausted list; automatic Rio reuses incompatible
// typed members. Neither route returns a partial class equivalence.
test("an incompatible second use of a generated union head refuses reconstruction", () =>
  check(
    "snapshot-consumed",
    prefixes +
      ":C a owl:Class; owl:unionOf ([owl:onProperty :p; owl:someValuesFrom [a rdfs:Datatype; owl:unionOf (:C xsd:string)]] :X), (xsd:integer xsd:boolean) .\n",
    null,
  ));

test("independent live generated heads both contribute their class equivalences", () =>
  check(
    "snapshot-live",
    prefixes +
      ":C a owl:Class; owl:unionOf (:X :Y), (xsd:integer xsd:boolean) .\n",
    [
      declare(cls("C")),
      equivalent("C", "X", "Y"),
      equivalent("C", xsd + "boolean", xsd + "integer"),
    ],
  ));

test("two named owners can reuse one complete labelled class list", () =>
  check(
    "labelled-union",
    prefixes +
      ":C a owl:Class; owl:unionOf _:h . :D a owl:Class; owl:unionOf _:h . _:h rdf:first :X; rdf:rest (:Y) .\n",
    [
      declare(cls("C")),
      declare(cls("D")),
      equivalent("C", "X", "Y"),
      equivalent("D", "X", "Y"),
    ],
  ));

const singletons = [
  ["Classes", ":A a owl:Class; owl:equivalentClass :A .", cls("A")],
  [
    "ObjectProperties",
    ":q a owl:ObjectProperty; owl:equivalentProperty :q .",
    entity("ObjectProperty", "q"),
  ],
  [
    "DataProperties",
    ":q a owl:DatatypeProperty; owl:equivalentProperty :q .",
    entity("DataProperty", "q"),
  ],
];

async function load(text, format = OWLDocumentFormats.TURTLE, options = {}) {
  const manager = OWLManager.createOWLOntologyManager(java);
  const ontology = await manager.loadOntologyFromOntologyDocument(
    new StringDocumentSource(text, { format }),
    { ...java, ...options },
  );
  return { manager, ontology };
}
const tuples = (ontology) =>
  [...ontology.getAxioms()].map((a) => a.toStructuralTuple());

const disjointOwner = (members, label) =>
  `[] a owl:AllDisjointClasses; owl:members (${members}); rdfs:label "${label}" . `;

test.each([true, false])(
  "permuted class sets keep the last nested source arity and each label (annotations %s)",
  async (loadAnnotationAxioms) => {
    const text =
      prefixes +
      ":p a owl:DatatypeProperty . " +
      '_:a a owl:Restriction; owl:onProperty :p; owl:someValuesFrom [a rdfs:Datatype; owl:unionOf (xsd:string "skip")] . ' +
      '_:b a owl:Restriction; owl:onProperty :p; owl:someValuesFrom [a rdfs:Datatype; owl:unionOf (xsd:string "skip" "skip")] . ' +
      disjointOwner("_:a :C _:b :D", "one") +
      disjointOwner("_:b :D _:a :C", "two") +
      disjointOwner(":D _:a :C _:b", "three") +
      disjointOwner("_:a :E _:b :C", "one");
    const { manager, ontology } = await load(text, undefined, {
      loadAnnotationAxioms,
      maxAxioms: 5,
    });
    const literalType = entity("Datatype", xsd + "string");
    const restriction = [
      "OWLDataSomeValuesFrom",
      [dataProperty("p")],
      ["OWLDataUnionOf", [literalType]],
    ];
    const expected = (other, label) => [
      "OWLDisjointClassesAxiom",
      [cls("C"), cls(other), restriction],
      [
        [
          "OWLAnnotation",
          entity(
            "AnnotationProperty",
            "http://www.w3.org/2000/01/rdf-schema#label",
          ),
          ["OWLLiteral", label, "", literalType],
          [],
        ],
      ],
    ];
    expectAxioms(tuples(ontology), [
      declare(dataProperty("p")),
      expected("D", "one"),
      expected("D", "two"),
      expected("D", "three"),
      expected("E", "one"),
    ]);
    for (const axiom of ontology.getAxiomsByType("OWLDisjointClassesAxiom")) {
      const label = axiom.annotations[0].value.lexicalForm;
      expect(readSourceArity(axiom.classExpressions[2].filler)).toEqual({
        field: "operands",
        minimum: 2,
        originalCount: label === "two" ? 2 : 3,
      });
    }
    expect(
      manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples(),
    ).toEqual([]);
    await expect(
      load(text, undefined, { loadAnnotationAxioms, maxAxioms: 4 }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxAxioms",
      limit: 4,
    });
  },
);

test("a supplied disjoint-class operation sees each physical permutation and label", async () => {
  const variants = [
    ["one", ["C", "D", "C", "E"]],
    ["two", ["E", "C", "D", "C"]],
    ["one", ["D", "E", "C", "C"]],
  ];
  const text =
    prefixes +
    variants
      .map(([label, names]) =>
        disjointOwner(names.map((name) => ":" + name).join(" "), label),
      )
      .join("");
  const calls = [];
  class Supplied extends OWLDataFactory {
    getOWLDisjointClassesAxiom(values, annotations) {
      calls.push([
        annotations[0].value.lexicalForm,
        values.map((v) => v.iri.value.slice("urn:roles:".length)),
      ]);
      return super.getOWLDisjointClassesAxiom(values, annotations);
    }
  }
  const manager = OWLManager.createOWLOntologyManager({
    ...java,
    dataFactory: new Supplied(java),
  });
  const ontology = await manager.loadOntologyFromOntologyDocument(
    new StringDocumentSource(text, { format: formats[0] }),
    { ...java, maxAxioms: 2 },
  );
  expect(calls).toHaveLength(variants.length);
  expect(calls).toEqual(expect.arrayContaining(variants));
  expect(ontology.getAxiomCount()).toBe(2);
});

test.each(singletons)(
  "two validated equal operands produce one Equivalent%s axiom",
  async (kind, body, term) => {
    const text = prefixes + body + "\n";
    const expected = [
      declare(term),
      ["OWLEquivalent" + kind + "Axiom", [term], []],
    ];
    await check("singleton-" + kind, text, expected);
    await expect(load(text, undefined, { maxAxioms: 1 })).rejects.toMatchObject(
      {
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: 1,
      },
    );
    const { manager, ontology } = await load(text, undefined, { maxAxioms: 2 });
    expectAxioms(tuples(ontology), expected);
    for (const format of formats) {
      const target = new StringDocumentTarget();
      await manager.saveOntology(ontology, format, target);
      const restored = await load(target.toString(), format);
      expectAxioms(tuples(restored.ontology), expected);
    }
  },
);

const pairKinds = [
  ["sameAs", "OWLSameIndividualAxiom"],
  ["differentFrom", "OWLDifferentIndividualsAxiom"],
];
test.each(pairKinds)(
  "singleton owl:%s keeps both RDF visits and the same payload after either writer",
  async (field, kind) => {
    for (const annotated of [false, true]) {
      const body = annotated
        ? ` _:a a owl:Axiom; owl:annotatedSource :s;owl:annotatedProperty owl:${field};owl:annotatedTarget :s;rdfs:label "hi" . `
        : `:s owl:${field} :s .`;
      const annotations = annotated
        ? [
            [
              "OWLAnnotation",
              entity(
                "AnnotationProperty",
                "http://www.w3.org/2000/01/rdf-schema#label",
              ),
              ["OWLLiteral", "hi", "", entity("Datatype", xsd + "string")],
              [],
            ],
          ]
        : [];
      const expected = [[kind, [entity("NamedIndividual", "s")], annotations]];
      const { manager, ontology } = await load(prefixes + body, undefined, {
        maxAxioms: 1,
      });
      expect(tuples(ontology)).toEqual(expected);
      for (const format of formats) {
        const target = new StringDocumentTarget();
        await manager.saveOntology(ontology, format, target);
        for (const loadAnnotationAxioms of [true, false]) {
          const restored = await load(target.toString(), format, {
            loadAnnotationAxioms,
            maxAxioms: 1,
          });
          expect(tuples(restored.ontology)).toEqual(expected);
          const [axiom] = restored.ontology.getAxioms();
          expect(readSourceArity(axiom)).toEqual({
            field: "individuals",
            minimum: 2,
            originalCount: 2,
          });
          expect(
            restored.manager
              .getOntologyFormat(restored.ontology)
              .getOntologyLoaderMetaData()
              .getUnparsedTriples(),
          ).toEqual([]);
        }
      }
    }
  },
);

test.each(pairKinds)(
  "a lossy owl:%s singleton projection refuses before opening either RDF sink",
  async (_, kind) => {
    const manager = OWLManager.createOWLOntologyManager(java);
    const factory = createSourcePreservingDataFactory(
      manager.getOWLDataFactory(),
    );
    // The consumer rewrites the object of this self-triple to owl:Thing.
    const individual = factory.getOWLNamedIndividual(
      IRI.create("http://www.daml.org/2001/03/daml+oil#Thing"),
    );
    const ontology = manager.createOntology();
    manager.addAxiom(ontology, factory["get" + kind]([individual, individual]));
    for (const format of formats) {
      const target = new StringDocumentTarget();
      const sink = jest.fn();
      for (const output of [target, new StreamDocumentTarget(sink)])
        await expect(
          manager.saveOntology(ontology, format, output),
        ).rejects.toMatchObject({
          code: "ONTOLOGY_STORAGE_FAILED",
          reason: "ONTOLOGY_NOT_REPRESENTABLE",
        });
      expect(sink).not.toHaveBeenCalled();
      expect(target.toString()).toBe("");
    }
  },
);

test("an unanchored singleton remains readable and both RDF writers refuse it before publication", async () => {
  const expected = [["OWLEquivalentClassesAxiom", [cls("A")], []]];
  const text = prefixes + ":A a owl:Restriction; owl:equivalentClass :A .";
  await check("unanchored-singleton", text, expected);
  const { manager, ontology } = await load(text, undefined, { maxAxioms: 1 });
  expect(tuples(ontology)).toEqual(expected);
  for (const format of formats) {
    const target = new StringDocumentTarget();
    const sink = jest.fn();
    for (const output of [target, new StreamDocumentTarget(sink)]) {
      await expect(
        manager.saveOntology(ontology, format, output),
      ).rejects.toMatchObject({
        code: "ONTOLOGY_STORAGE_FAILED",
        reason: "ONTOLOGY_NOT_REPRESENTABLE",
      });
    }
    expect(sink).not.toHaveBeenCalled();
    expect(target.toString()).toBe("");
  }
});

test("ordinary subclass evidence anchors a singleton without adding a declaration", async () => {
  const expected = [
    ["OWLSubClassOfAxiom", cls("A"), cls("B"), []],
    ["OWLEquivalentClassesAxiom", [cls("A")], []],
  ];
  const text = prefixes + ":A rdfs:subClassOf :B; owl:equivalentClass :A .";
  const { manager, ontology } = await load(text);
  expectAxioms(tuples(ontology), expected);
  for (const format of formats) {
    const target = new StringDocumentTarget();
    await manager.saveOntology(ontology, format, target);
    const restored = await load(target.toString(), format);
    expectAxioms(tuples(restored.ontology), expected);
  }
});

test("singleton and SWRL projection share one reconstruction per RDF save", async () => {
  const declaration = prefixes + ":A a owl:Class . ";
  const withSingleton = declaration + ":A owl:equivalentClass :A . ";
  const withRule =
    withSingleton +
    "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. _:r a swrl:Imp; swrl:body rdf:nil; swrl:head rdf:nil .";
  const withSame = withRule + " :s owl:sameAs :s .";
  const withDifferent = withSame + " :t owl:differentFrom :t .";
  const inputs = await Promise.all(
    [declaration, withSingleton, withRule, withSame, withDifferent].map(
      (text) => load(text),
    ),
  );
  const translate = jest.spyOn(RdfToOwlTranslator.prototype, "translate");
  try {
    for (const [index, { manager, ontology }] of inputs.entries()) {
      expect(tuples(ontology)).toHaveLength(index + 1);
      for (const format of formats) {
        translate.mockClear();
        const target = new StringDocumentTarget();
        await manager.saveOntology(ontology, format, target);
        expect(translate).toHaveBeenCalledTimes(index ? 1 : 0);
        const restored = await load(target.toString(), format);
        expectAxioms(tuples(restored.ontology), tuples(ontology));
      }
    }
  } finally {
    translate.mockRestore();
  }
});

test.each([true, false])(
  "equal hasSelf operands keep a single accepted-use warning after RDF storage with annotations %s",
  async (loadAnnotationAxioms) => {
    const restriction =
      "a owl:Restriction; owl:onProperty :p; owl:hasSelf true";
    const text =
      prefixes +
      `:p a owl:DatatypeProperty . _:i ${restriction}; owl:equivalentClass [${restriction}] .`;
    const expected = [
      declare(entity("DataProperty", "p")),
      [
        "OWLEquivalentClassesAxiom",
        [["OWLObjectHasSelf", entity("ObjectProperty", "p")]],
        [],
      ],
    ];
    const checkDocument = async (manager, input, format) => {
      const { ontology, documents } =
        await manager.loadOntologyGraphFromOntologyDocument(
          new StringDocumentSource(input, { format }),
          { ...java, loadAnnotationAxioms, maxAxioms: 2 },
        );
      expectAxioms(tuples(ontology), expected);
      expect(
        manager
          .getOntologyFormat(ontology)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples(),
      ).toEqual([]);
      expect(documents[0].context.diagnostics).toEqual([
        expect.objectContaining({ code: "RDF_DATASET_GRAPHS_MERGED" }),
        expect.objectContaining({
          code: "RDF_PROPERTY_CATEGORY_REUSE",
          iri: "urn:roles:p",
          existingCategories: ["data"],
          requestedCategory: "object",
        }),
      ]);
      return ontology;
    };
    const manager = OWLManager.createOWLOntologyManager(java);
    const ontology = await checkDocument(
      manager,
      text,
      OWLDocumentFormats.TURTLE,
    );
    for (const format of formats) {
      const target = new StringDocumentTarget();
      await manager.saveOntology(ontology, format, target);
      await checkDocument(
        OWLManager.createOWLOntologyManager(java),
        target.toString(),
        format,
      );
    }
  },
);

// Explicit Turtle and automatic Java 5.5.1, facet-shared and facet-distinct.
// The two lists have different heads even when they name the same facet.
function facets(second) {
  const atom = (property, item) =>
    "[a swrl:ClassAtom; swrl:classPredicate [ a owl:Restriction; owl:onProperty :" +
    property +
    "; owl:someValuesFrom [ a rdfs:Datatype; owl:onDatatype xsd:integer; owl:withRestrictions (" +
    item +
    ") ] ]; swrl:argument1 :v]";
  return (
    prefixes +
    "@prefix swrl: <http://www.w3.org/2003/11/swrl#> .\n@prefix daml: <http://www.daml.org/2001/03/daml+oil#>.\n" +
    ":p a owl:DatatypeProperty . :q a owl:DatatypeProperty . _:facet xsd:minInclusive 2 . :v a swrl:Variable . _:r a swrl:Imp; swrl:body (" +
    atom("p", "_:facet") +
    " " +
    atom("q", second) +
    ") ."
  );
}

const integer = entity("Datatype", xsd + "integer");
const minimum = [
  "OWLFacetRestriction",
  iri(xsd + "minInclusive"),
  ["OWLLiteral", "2", "", integer],
];
const facetAtom = (name, restrictions) => [
  "SWRLClassAtom",
  [
    "OWLDataSomeValuesFrom",
    [dataProperty(name)],
    ["OWLDatatypeRestriction", integer, restrictions],
  ],
  ["SWRLVariable", iri("v")],
];

test.each([
  ["facet-shared", "_:facet", []],
  ["facet-distinct", "[xsd:minInclusive 2]", [minimum]],
])(
  "%s keeps the facet owned by each consuming acquisition",
  async (id, second, restrictions) => {
    const text = facets(second);
    const expected = [
      declare(dataProperty("p")),
      declare(dataProperty("q")),
      [
        "SWRLRule",
        [facetAtom("p", [minimum]), facetAtom("q", restrictions)],
        [],
        [],
      ],
    ];
    await check(id, text, expected);
    if (restrictions.length) return;
    const { manager, ontology } = await load(text);
    expectAxioms(tuples(ontology), expected);
    for (const format of formats) {
      const target = new StringDocumentTarget();
      await expect(
        manager.saveOntology(ontology, format, target),
      ).rejects.toMatchObject({
        reason: "ONTOLOGY_NOT_REPRESENTABLE",
      });
      expect(target.toString()).toBe("");
    }
  },
);

test.each(["proxy", "subclass", "override"])(
  "exhausted facets respect the original %s factory",
  async (mode) => {
    const { createTurtleSyntaxAdapter } =
      await import("../parsing/rdf/n3SyntaxAdapter.js");
    const { OWLOntologyLoaderConfiguration } = await import("../../index.js");
    const configuration = new OWLOntologyLoaderConfiguration(java);
    const calls = [];
    class Supplied extends OWLDataFactory {
      getOWLDatatypeRestriction(datatype, facets) {
        calls.push(facets.length);
        return super.getOWLDatatypeRestriction(datatype, facets);
      }
    }
    const factory = new OWLDataFactory(java);
    const observed = Supplied.prototype.getOWLDatatypeRestriction.bind(factory);
    if (mode === "override") factory.getOWLDatatypeRestriction = observed;
    const dataFactory =
      mode === "proxy"
        ? new Proxy(factory, {
            get(target, key) {
              if (key === "getOWLDatatypeRestriction") return observed;
              const method = Reflect.get(target, key);
              return typeof method === "function"
                ? method.bind(target)
                : method;
            },
          })
        : mode === "subclass"
          ? new Supplied(java)
          : factory;
    const body =
      "_:f xsd:minInclusive 2 . " +
      ["p", "q"]
        .map(
          (p) =>
            ":" +
            p +
            " a owl:DatatypeProperty ; rdfs:range [a rdfs:Datatype; owl:onDatatype xsd:integer; owl:withRestrictions (_:f)] .",
        )
        .join(" ");
    const parsed = await createTurtleSyntaxAdapter().parse(
      new StringDocumentSource(prefixes + body, { format: formats[0] }),
      configuration,
    );
    try {
      await expect(
        new RdfToOwlTranslator({ dataFactory }).translate(parsed.dataset, {
          configuration,
        }),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        observed: 0,
        predicate: "http://www.w3.org/2002/07/owl#withRestrictions",
      });
      expect(calls).toEqual([1]);
    } finally {
      parsed.dataset.release();
    }
  },
);

test.each([
  [
    ":C owl:hasKey rdf:nil .",
    ["OWLHasKeyAxiom", cls("C"), [], [], []],
    "getOWLHasKeyAxiom",
  ],
  [
    ':C owl:oneOf ("x") .',
    ["OWLEquivalentClassesAxiom", [cls("C"), ["OWLObjectOneOf", []]], []],
    "getOWLObjectOneOf",
  ],
])(
  "an omitted direct factory follows each call's effective profile for %s",
  async (body, expected, operation) => {
    const { createTurtleSyntaxAdapter } =
      await import("../parsing/rdf/n3SyntaxAdapter.js");
    const { OWLOntologyLoaderConfiguration } = await import("../../index.js");
    const configuration = new OWLOntologyLoaderConfiguration(java);
    const parsed = await createTurtleSyntaxAdapter().parse(
      new StringDocumentSource(prefixes + body, { format: formats[0] }),
      configuration,
    );
    const defaults = new RdfToOwlTranslator();
    const explicit = new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory(java),
    });
    const observed = async (reader, settings = configuration) => {
      const result = await reader.translate(parsed.dataset, {
        configuration: settings,
      });
      return {
        axioms: [...result.ontology.getAxioms()].map((a) =>
          a.toStructuralTuple(),
        ),
        residual: result.context.loaderMetaData.getUnparsedTriples(),
      };
    };
    try {
      const target = { axioms: [expected], residual: [] };
      expect(await observed(explicit)).toEqual(target);
      expect(await observed(defaults)).toEqual(target);
      const supplied = new OWLDataFactory();
      const spy = jest.spyOn(supplied, operation);
      await expect(
        observed(new RdfToOwlTranslator({ dataFactory: supplied })),
      ).rejects.toBeInstanceOf(RangeError);
      expect(spy).toHaveBeenCalledTimes(1);
      for (const parsingMode of ["compatible", "strict", "preserve"]) {
        const settings = new OWLOntologyLoaderConfiguration({
          behaviorProfileId: "normative-v1",
          parsingMode,
        });
        const observeDefault = (reader) =>
          observed(reader, settings).catch((e) => ({
            name: e.name,
            code: e.code,
            message: e.message,
          }));
        expect(await observeDefault(defaults)).toEqual(
          await observeDefault(
            new RdfToOwlTranslator({ dataFactory: new OWLDataFactory() }),
          ),
        );
        expect(await observed(defaults)).toEqual(target);
      }
    } finally {
      parsed.dataset.release();
    }
  },
);

test("private source recovery leaves ordinary factory minima intact", () => {
  const factory = new OWLDataFactory(java);
  const name = IRI.create("urn:roles:q");
  const c = factory.getOWLClass(name);
  const op = factory.getOWLObjectProperty(name);
  const dp = factory.getOWLDataProperty(name);
  const individual = factory.getOWLNamedIndividual(name);
  for (const [, kind] of pairKinds)
    expect(() => factory["get" + kind]([individual, individual])).toThrow(
      RangeError,
    );
  expect(() => factory.getOWLEquivalentClassesAxiom([c, c])).toThrow(
    RangeError,
  );
  expect(() => factory.getOWLEquivalentObjectPropertiesAxiom([op, op])).toThrow(
    RangeError,
  );
  expect(() => factory.getOWLEquivalentDataPropertiesAxiom([dp, dp])).toThrow(
    RangeError,
  );
  expect(() =>
    factory.getOWLDatatypeRestriction(
      factory.getOWLDatatype(IRI.create(xsd + "integer")),
      [],
    ),
  ).toThrow(RangeError);
});
