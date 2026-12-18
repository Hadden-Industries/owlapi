import { afterAll, expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
const { observeDirect } =
  await import("../../util/owlapi-reference/java-traversal-direct.mjs");
const {
  observeManager,
  traversalInventory,
  traversalSource,
  matchesReconstructionRefusal,
} = await import("../../util/owlapi-reference/java-traversal-observation.mjs");
const { OWLDataFactory, OWLOntologyLoaderConfiguration, OWLManager } =
  await import("../../index.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { createTurtleSyntaxAdapter } =
  await import("../parsing/rdf/n3SyntaxAdapter.js");
afterAll(() => jest.unstable_unmockModule(seam));

const iri = (name) => ["IRI", name.includes(":") ? name : "urn:roles:" + name];
const entity = (kind, name) => ["OWL" + kind, iri(name)];
const op = (name) => entity("ObjectProperty", name);
const dp = (name) => entity("DataProperty", name);
const cls = (name) => entity("Class", name);
const individual = (name) => entity("NamedIndividual", name);
const string = entity("Datatype", "http://www.w3.org/2001/XMLSchema#string");
const ax = (kind, ...parts) => ["OWL" + kind + "Axiom", ...parts, []];
const label = (value, annotations = []) => [
  "OWLAnnotation",
  entity("AnnotationProperty", "http://www.w3.org/2000/01/rdf-schema#label"),
  ["OWLLiteral", value, "", string],
  annotations,
];
const chain = (name, value) => [
  "OWLSubPropertyChainOfAxiom",
  [op("q"), op("p")],
  op(name),
  value ? [label(value)] : [],
];
const functional = ax("FunctionalObjectProperty", op("q"));
const declaredR = ax("Declaration", op("r"));
const disjointQR = ax("DisjointObjectProperties", [op("q"), op("r")]);
const generated = [
  declaredR,
  disjointQR,
  ax("DisjointObjectProperties", [op("p"), op("q")]),
];
const domainPair = (kind, property) => [
  ax("DataPropertyRange", dp("q"), string),
  ["OWL" + kind + "PropertyDomainAxiom", property, cls("a"), [label("hi")]],
  chain("z", "test"),
];
const prior = [ax("Declaration", cls("C")), functional, chain("h")];

// Complete released native results. Suppressing annotation axioms does not
// suppress labels on logical axioms or the reifier's last-addition check.
const expected = new Map([
  ["E6-label", null],
  ["E6-no-label", [functional, chain("h")]],
  ["E6-prior-label", prior],
  ["E6-prior-no-label", prior],
  ["E6-label-reversed", null],
  ["E6-no-label-reversed", [functional, chain("h")]],
  ["E6-prior-label-reversed", prior],
  ["E6-prior-no-label-reversed", prior],
  ["E6", [functional, chain("h")]],
  ["C9", [functional, chain("h")]],
  ["R6", [ax("Declaration", cls("a")), functional, chain("h")]],
  ["J7", prior],
  ["J7-label", prior],
  ["J6", [functional, chain("z", "hi")]],
  ["J6-reversed", [functional, chain("z", "hi")]],
  ["J6-anonymous", [functional, chain("z", "chain")]],
  [
    "J8",
    [
      declaredR,
      ax("Declaration", dp("q")),
      disjointQR,
      ["OWLFunctionalDataPropertyAxiom", dp("q"), [label("hi")]],
    ],
  ],
  [
    "J9",
    [declaredR, disjointQR, ax("DisjointDataProperties", [dp("q"), dp("s")])],
  ],
  // Fresh explicit native observations, not the distribution over advanced
  // generated IDs or over independently seeded automatic Rio parses.
  ["E7-xy", domainPair("Data", dp("q"))],
  ["E7-yx", domainPair("Object", op("q"))],
  [
    "E8",
    [declaredR, disjointQR, ax("DisjointDataProperties", [dp("p"), dp("q")])],
  ],
  ["E8-generated-turtle", generated],
  ["E8-generated-rdfxml", generated],
]);
for (const field of [
  "onClass",
  "onDataRange",
  "onProperty",
  "someValuesFrom",
  "allValuesFrom",
]) {
  const name = "http://www.w3.org/2002/07/owl#" + field;
  const axioms = [ax("Declaration", dp(name)), ax("Declaration", op(name))];
  if (field === "onClass" || field === "onDataRange")
    axioms.push([
      "OWLObjectPropertyAssertionAxiom",
      op(name),
      individual("s"),
      individual("a"),
      [label("test")],
    ]);
  expected.set("J3-" + field, axioms);
}

const disjointReuse = new Map([
  ["J8", "object"],
  ["E8", "data"],
  ["J9", "data"],
]);
const entries = traversalInventory(
  [...expected.keys()].map((id) =>
    traversalCases.find((fixture) => fixture.id === id),
  ),
  [7],
)
  .filter(
    ({ request, mode }) => request.format !== "auto" && mode !== "default",
  )
  .flatMap((entry) => {
    if (!disjointReuse.has(entry.request.id)) return [entry];
    const mode = entry.mode === "noAnn" ? "quietNoAnn" : "quiet";
    const key = entry.key.replace(
      JSON.stringify(entry.mode),
      JSON.stringify(mode),
    );
    return [entry, { ...entry, key, mode }];
  });

for (const observe of [observeDirect, observeManager])
  test.each(entries)(
    observe.name + " $request.id $transport $mode settles reified axioms",
    async (entry) => {
      const axioms = expected.get(entry.request.id);
      const row = await observe(entry);
      if (!axioms) {
        const failure = {
          type: "java.lang.IllegalStateException",
          message: "no axiom added yet by the consumer",
        };
        expect(row.failure).toMatchObject({
          syntaxError: true,
          name: "OWLSyntaxError",
          code: "OWL_SYNTAX_ERROR",
          phase: "reconstruction",
          cause: failure.message,
        });
        if (observe === observeManager) {
          expect(
            matchesReconstructionRefusal({ failure, retained: [] }, row),
          ).toBe(true);
          expect(row.issues).toEqual([]);
          expect(row.retry.issues).toEqual([]);
        }
        return;
      }
      expect(row.failure).toBeNull();
      expect(row.axioms).toHaveLength(axioms.length);
      expect(row.axioms).toEqual(expect.arrayContaining(axioms));
      expect(row.unparsed).toEqual([]);
      expect(row.annotations).toEqual([]);
      expect(row.imports).toEqual([]);
      const requested = disjointReuse.get(entry.request.id);
      if (requested) {
        expect(row.diagnostics).toEqual([
          expect.objectContaining({ code: "RDF_DATASET_GRAPHS_MERGED" }),
          ...(entry.mode.startsWith("quiet")
            ? []
            : [
                expect.objectContaining({
                  code: "RDF_PROPERTY_CATEGORY_REUSE",
                  iri: "urn:roles:q",
                  existingCategories: [
                    requested === "object" ? "data" : "object",
                  ],
                  requestedCategory: requested,
                }),
              ]),
        ]);
      }
    },
  );

const payloadEntries = traversalInventory(
  [
    {
      id: "nested-logical",
      format: "turtle",
      text:
        prefixes +
        ':C rdfs:subClassOf :D . _:a a owl:Axiom; owl:annotatedSource :C; owl:annotatedProperty rdfs:subClassOf; owl:annotatedTarget :D; rdfs:label "hi" . _:n a owl:Annotation; owl:annotatedSource _:a; owl:annotatedProperty rdfs:label; owl:annotatedTarget "hi"; rdfs:comment "inner" .\n',
    },
    {
      id: "literal-target",
      format: "turtle",
      text:
        prefixes +
        ':p a owl:DatatypeProperty . :s :p "value" . _:a a owl:Axiom; owl:annotatedSource :s; owl:annotatedProperty :p; owl:annotatedTarget "value"; rdfs:label "hi" .\n',
    },
  ],
  [7],
).filter(
  ({ request, mode }) => request.format === "turtle" && mode !== "default",
);

const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const owl = "http://www.w3.org/2002/07/owl#";
const named = (value) => ({ termType: "NamedNode", value });
const rdfLiteral = (value) => ({
  termType: "Literal",
  value,
  datatype: named("http://www.w3.org/2001/XMLSchema#string"),
  language: "",
});
const inner = [
  "OWLAnnotation",
  entity("AnnotationProperty", rdfs + "comment"),
  ["OWLLiteral", "inner", "", string],
  [],
];
for (const observe of [observeDirect, observeManager])
  test.each(payloadEntries)(
    observe.name +
      " $request.id $transport $mode preserves the logical payload",
    async (entry) => {
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.annotations).toEqual([]);
      expect(row.imports).toEqual([]);
      if (entry.request.id === "literal-target") {
        expect(row.axioms).toHaveLength(2);
        expect(row.axioms).toEqual(
          expect.arrayContaining([
            ax("Declaration", dp("p")),
            [
              "OWLDataPropertyAssertionAxiom",
              dp("p"),
              individual("s"),
              ["OWLLiteral", "value", "", string],
              [label("hi")],
            ],
          ]),
        );
        expect(row.unparsed).toEqual([]);
        return;
      }
      expect(row.axioms).toEqual([
        ["OWLSubClassOfAxiom", cls("C"), cls("D"), [label("hi", [inner])]],
      ]);
      // The Java tuple reporter sorts triples. Keep the reader's pending
      // order and compare the two document-local blank roles independently.
      const source = row.unparsed[0];
      const blank = { termType: "BlankNode", value: expect.any(String) };
      expect(source).toMatchObject({ subject: blank, object: blank });
      expect(source.subject).not.toEqual(source.object);
      const subject = source.subject;
      expect(row.unparsed).toEqual([
        {
          subject,
          predicate: named(owl + "annotatedSource"),
          object: source.object,
        },
        {
          subject,
          predicate: named(owl + "annotatedProperty"),
          object: named(rdfs + "label"),
        },
        {
          subject,
          predicate: named(owl + "annotatedTarget"),
          object: rdfLiteral("hi"),
        },
      ]);
    },
  );

const negativeEntries = traversalInventory(
  [
    ["object", "owl:targetIndividual :o"],
    ["data", 'owl:targetValue "value"'],
    ["mixed-object", 'owl:targetIndividual "unselected", :o'],
    [
      "mixed-data",
      'owl:targetIndividual "unselected"; owl:targetValue :o, "value"',
    ],
    ["legacy", 'rdf:object "value"'],
  ].map(([id, target]) => {
    const object = id.endsWith("object");
    const operands =
      id === "legacy"
        ? "rdf:subject :s; rdf:predicate :p"
        : "owl:sourceIndividual :s; owl:assertionProperty :p";
    return {
      id,
      format: "turtle",
      text:
        prefixes +
        `:p a owl:${object ? "Object" : "Datatype"}Property . ` +
        `_:n a owl:NegativePropertyAssertion; ${operands}; ${target}; rdfs:label "hi" .`,
    };
  }),
  [7],
).filter(
  ({ request, mode }) => request.format === "turtle" && mode !== "default",
);

for (const observe of [observeDirect, observeManager])
  test.each(negativeEntries)(
    observe.name +
      " $request.id $transport $mode selects typed negative operands",
    async (entry) => {
      const { id } = entry.request;
      const object = id.endsWith("object");
      const property = object ? op("p") : dp("p");
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual([
        ax("Declaration", property),
        [
          object
            ? "OWLNegativeObjectPropertyAssertionAxiom"
            : "OWLNegativeDataPropertyAssertionAxiom",
          property,
          individual("s"),
          object ? individual("o") : ["OWLLiteral", "value", "", string],
          [label("hi")],
        ],
      ]);
      if (!id.startsWith("mixed-")) {
        expect(row.unparsed).toEqual([]);
        return;
      }
      const subject = row.unparsed[0].subject;
      expect(subject).toMatchObject({
        termType: "BlankNode",
        value: expect.any(String),
      });
      const residual = [
        {
          subject,
          predicate: named(owl + "targetIndividual"),
          object: rdfLiteral("unselected"),
        },
      ];
      if (!object)
        residual.push({
          subject,
          predicate: named(owl + "targetValue"),
          object: named("urn:roles:o"),
        });
      expect(row.unparsed).toHaveLength(residual.length);
      expect(row.unparsed).toEqual(expect.arrayContaining(residual));
    },
  );

const detachedChainEntries = traversalInventory(
  [
    ["missing", ""],
    ["different", ":z owl:propertyChainAxiom (:p :q) . "],
    ["ambiguous", ":z owl:propertyChainAxiom (:q :p), (:q :p) . "],
  ].map(([id, base]) => ({
    id,
    format: "turtle",
    text:
      prefixes +
      base +
      '_:a a owl:Axiom; owl:annotatedSource :z; owl:annotatedProperty owl:propertyChainAxiom; owl:annotatedTarget (:q :p); rdfs:label "hi" .',
  })),
  [7],
).filter(
  ({ request, mode }) => request.format === "turtle" && mode !== "default",
);

for (const observe of [observeDirect, observeManager])
  test.each(detachedChainEntries)(
    observe.name +
      " $request.id $transport $mode preserves an unmatched reifier",
    async (entry) => {
      const { id } = entry.request;
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      const expectedChain =
        id === "different"
          ? ax("SubPropertyChainOf", [op("p"), op("q")], op("z"))
          : chain("z");
      expect(row.axioms).toEqual(id === "missing" ? [] : [expectedChain]);
      const target = row.unparsed.find(
        ({ predicate }) => predicate.value === owl + "annotatedTarget",
      );
      const blank = { termType: "BlankNode", value: expect.any(String) };
      expect(target).toMatchObject({ subject: blank, object: blank });
      expect(row.unparsed).toEqual(
        expect.arrayContaining([
          {
            subject: target.subject,
            predicate: named(owl + "annotatedSource"),
            object: named("urn:roles:z"),
          },
          {
            subject: target.subject,
            predicate: named(owl + "annotatedProperty"),
            object: named(owl + "propertyChainAxiom"),
          },
          {
            subject: target.subject,
            predicate: named(rdfs + "label"),
            object: rdfLiteral("hi"),
          },
        ]),
      );
    },
  );

const java = { behaviorProfileId: "java-owlapi-5.5.1" };
async function capped(entry, manager, maxAxioms) {
  const { request, transport } = entry;
  const source = traversalSource(request, transport, [7], []);
  const options = {
    parsingMode: "compatible",
    loadAnnotationAxioms: request.loadAnnotationAxioms,
    maxAxioms,
  };
  if (manager) {
    const owner = OWLManager.createOWLOntologyManager(java);
    return owner.loadOntologyFromOntologyDocument(source, options);
  }
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    ...options,
  });
  const { dataset, baseIRI } = await createTurtleSyntaxAdapter().parse(
    source,
    configuration,
  );
  try {
    const reader = new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory(java),
    });
    const { ontology } = await reader.translate(dataset, {
      configuration,
      documentIRI: request.documentIRI,
      baseIRI,
    });
    return ontology;
  } finally {
    dataset.release();
  }
}

for (const route of ["direct", "manager"])
  test.each(
    entries.filter(
      ({ request, mode }) =>
        !mode.startsWith("quiet") &&
        ["J6", "J6-reversed", "J8"].includes(request.id),
    ),
  )(
    route +
      " $request.id $transport $mode charges each surviving axiom exactly once",
    async (entry) => {
      const axioms = expected.get(entry.request.id);
      const cap = axioms.length;
      const ontology = await capped(entry, route === "manager", cap);
      const actual = [...ontology.getAxioms()].map((item) =>
        item.toStructuralTuple(),
      );
      expect(actual).toHaveLength(cap);
      expect(actual).toEqual(expect.arrayContaining(axioms));
      await expect(
        capped(entry, route === "manager", cap - 1),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: cap - 1,
      });
    },
  );
