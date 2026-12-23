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
const {
  OWLDataFactory,
  OWLOntologyLoaderConfiguration,
  OWLManager,
  StringDocumentSource,
  OWLDocumentFormats,
} = await import("../../index.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { StructuralSet } = await import("../../model/structural.js");
const { readSourceArity } = await import("../model/sourceArity.js");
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
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const owl = "http://www.w3.org/2002/07/owl#";
const named = (value) => ({ termType: "NamedNode", value });
const rdfLiteral = (value) => ({
  termType: "Literal",
  value,
  datatype: named("http://www.w3.org/2001/XMLSchema#string"),
  language: "",
});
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

const rootReifier = (source, predicate, target) =>
  `_:a a owl:Axiom; owl:annotatedSource ${source}; owl:annotatedProperty ${predicate}; owl:annotatedTarget ${target}; rdfs:label "hi" .`;
const ordinaryReified = [
  ["disjoint-class", "owl:disjointWith", ":D", ""],
  [
    "disjoint-union",
    "owl:disjointUnionOf",
    "_:h",
    "_:h rdf:first :A; rdf:rest (:B) . ",
  ],
  ["same-individual", "owl:sameAs", ":D", ""],
  ["different-individual", "owl:differentFrom", ":D", ""],
  [
    "aliased-subclass",
    "daml:subClassOf",
    "_:x",
    "@prefix daml: <http://www.daml.org/2001/03/daml+oil#>. _:x a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :T . ",
  ],
].map(([id, predicate, target, prefix]) => ({
  id,
  format: "turtle",
  text:
    prefixes +
    prefix +
    `:C ${predicate} ${target} . ` +
    rootReifier(":C", predicate, target),
}));

const ordinaryReifiedModels = new Map([
  ["disjoint-class", ["OWLDisjointClassesAxiom", [cls("C"), cls("D")]]],
  ["disjoint-union", ["OWLDisjointUnionAxiom", cls("C"), [cls("A"), cls("B")]]],
  [
    "same-individual",
    ["OWLSameIndividualAxiom", [individual("C"), individual("D")]],
  ],
  [
    "different-individual",
    ["OWLDifferentIndividualsAxiom", [individual("C"), individual("D")]],
  ],
  [
    "aliased-subclass",
    [
      "OWLSubClassOfAxiom",
      cls("C"),
      ["OWLObjectSomeValuesFrom", op("p"), cls("T")],
    ],
  ],
]);

function explicitEntries(fixtures) {
  return traversalInventory(fixtures, [7]).filter(
    ({ request, mode }) => request.format === "turtle" && mode !== "default",
  );
}

for (const observe of [observeDirect, observeManager])
  test.each(explicitEntries(ordinaryReified))(
    observe.name +
      " $request.id $transport $mode preserves the reified ordinary axiom",
    async (entry) => {
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.unparsed).toEqual([]);
      expect(row.axioms).toEqual([
        [...ordinaryReifiedModels.get(entry.request.id), [label("hi")]],
      ]);
    },
  );

const malformedReifier = [
  ["no-target", "annotatedTarget", "", 0],
  ["no-property", "annotatedProperty", "", 0],
  ["two-targets", "annotatedTarget", "owl:annotatedTarget :D, :E; ", 2],
  ["blank-property", "annotatedProperty", "owl:annotatedProperty _:p; ", 1],
];
const badOwnerEntries = explicitEntries(
  malformedReifier.map(([id, field, value]) => ({
    id,
    format: "turtle",
    text:
      prefixes +
      ":C rdfs:subClassOf :D . " +
      rootReifier(":C", "rdfs:subClassOf", ":D").replace(
        new RegExp(`owl:${field} [^;]+; `),
        value,
      ),
  })),
);

for (const observe of [observeDirect, observeManager])
  test.each(badOwnerEntries)(
    observe.name +
      " $request.id $transport $mode validates reifier fields before matching",
    async (entry) => {
      const [, field, , observed] = malformedReifier.find(
        ([id]) => id === entry.request.id,
      );
      const row = await observe(entry);
      expect(row.failure).toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        phase: "reconstruction",
      });
      if (observed === 1) expect(row.failure.message).toMatch(/IRI/);
      else {
        expect(row.failure.message).toContain(owl + field);
        if (observe === observeDirect)
          expect(row.failure.observed).toBe(observed);
      }
    },
  );

const disjointDiagnostics = [
  [
    "encounter-order",
    ":r a owl:ObjectProperty . :z a owl:DatatypeProperty . :a a owl:DatatypeProperty . [] a owl:AllDisjointProperties; owl:members (:r :z :a :z) .",
    [
      ["RDF_PROPERTY_CATEGORY_REUSE", "z", "data", "object"],
      ["RDF_PROPERTY_CATEGORY_REUSE", "a", "data", "object"],
      ["RDF_PROPERTY_CATEGORY_REUSE", "z", "data", "object"],
    ],
    4,
  ],
  [
    "annotation-member",
    ":r a owl:ObjectProperty . :q a owl:AnnotationProperty . [] a owl:AllDisjointProperties; owl:members (:r :q) .",
    [["RDF_PROPERTY_CATEGORY_REUSE", "q", "annotation", "object"]],
    3,
  ],
  [
    "pairwise",
    ":p a owl:DatatypeProperty, owl:ObjectProperty . :q a owl:ObjectProperty . :q owl:propertyDisjointWith :p .",
    [
      ["RDF_PROPERTY_CATEGORY_PUNNING", "p", undefined, undefined],
      ["RDF_PROPERTY_CATEGORY_REUSE", "p", "data", "object"],
    ],
    4,
  ],
  [
    "negative-use",
    ":p rdf:value :v . [] a owl:NegativePropertyAssertion; owl:sourceIndividual :s; owl:assertionProperty :p; owl:targetIndividual :o .",
    [["RDF_UNCONSUMED_OWL_TRIPLE", undefined, undefined, undefined]],
    1,
  ],
];

for (const observe of [observeDirect, observeManager])
  test.each(
    explicitEntries(
      disjointDiagnostics.map(([id, body]) => ({
        id,
        format: "turtle",
        text: prefixes + body,
      })),
    ),
  )(
    observe.name +
      " $request.id $transport $mode preserves admitted-property diagnostics",
    async (entry) => {
      const { id } = entry.request;
      const [, , warnings, count] = disjointDiagnostics.find(
        (item) => item[0] === id,
      );
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toHaveLength(count);
      expect(row.axioms.map((axiom) => axiom[0])).toContain(
        id === "negative-use"
          ? "OWLNegativeObjectPropertyAssertionAxiom"
          : "OWLDisjointObjectPropertiesAxiom",
      );
      expect(row.diagnostics[0].code).toBe("RDF_DATASET_GRAPHS_MERGED");
      expect(
        row.diagnostics
          .slice(1)
          .map((warning) => [
            warning.code,
            warning.iri?.slice("urn:roles:".length),
            warning.existingCategories?.[0],
            warning.requestedCategory,
          ]),
      ).toEqual(warnings);
      if (id === "negative-use") {
        expect(row.unparsed).toEqual([
          {
            subject: named("urn:roles:p"),
            predicate: named(
              "http://www.w3.org/1999/02/22-rdf-syntax-ns#value",
            ),
            object: named("urn:roles:v"),
          },
        ]);
      } else expect(row.unparsed).toEqual([]);
    },
  );

const inner = [
  "OWLAnnotation",
  entity("AnnotationProperty", rdfs + "comment"),
  ["OWLLiteral", "inner", "", string],
  [],
];
const nestedOwner = (owner, note) =>
  ` _:${owner} a owl:Annotation; owl:annotatedSource _:a; owl:annotatedProperty rdfs:label; owl:annotatedTarget "hi"; rdfs:comment "${note}" .`;
const twoNestedEntries = traversalInventory(
  [false, true].map((reversed) => ({
    id: reversed ? "nested-two-reordered" : "nested-two",
    format: "turtle",
    text:
      prefixes +
      ":C rdfs:subClassOf :D . " +
      rootReifier(":C", "rdfs:subClassOf", ":D") +
      (reversed
        ? nestedOwner("n2", "two") + nestedOwner("n1", "one")
        : nestedOwner("n1", "one") + nestedOwner("n2", "two")),
  })),
  [7],
).filter(({ mode }) => mode !== "default");

for (const observe of [observeDirect, observeManager])
  test.each(twoNestedEntries)(
    observe.name +
      " $request.id $request.format $transport $mode selects one nested owner",
    async (entry) => {
      const selected = entry.request.id.endsWith("reordered") ? "two" : "one";
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual([
        [
          "OWLSubClassOfAxiom",
          cls("C"),
          cls("D"),
          [
            label("hi", [
              [inner[0], inner[1], ["OWLLiteral", selected, "", string], []],
            ]),
          ],
        ],
      ]);
      const byOwner = Map.groupBy(row.unparsed, (quad) => quad.subject.value);
      expect(byOwner.size).toBe(2);
      const carrier = row.unparsed.find(
        ({ predicate }) => predicate.value === owl + "annotatedSource",
      ).object;
      expect(carrier.termType).toBe("BlankNode");
      for (const [owner, quads] of byOwner) {
        expect(owner).not.toBe(carrier.value);
        expect(quads).toHaveLength(3);
        expect(quads).toEqual(
          expect.arrayContaining([
            {
              subject: { termType: "BlankNode", value: owner },
              predicate: named(owl + "annotatedSource"),
              object: carrier,
            },
            {
              subject: { termType: "BlankNode", value: owner },
              predicate: named(owl + "annotatedProperty"),
              object: named(rdfs + "label"),
            },
            {
              subject: { termType: "BlankNode", value: owner },
              predicate: named(owl + "annotatedTarget"),
              object: rdfLiteral("hi"),
            },
          ]),
        );
      }
    },
  );

// The Java tuple reporter sorts triples. Keep the reader's pending order
// and compare the two document-local blank roles independently.
function expectChildLinks(unparsed, target) {
  const source = unparsed[0];
  const blank = { termType: "BlankNode", value: expect.any(String) };
  expect(source).toMatchObject({ subject: blank, object: blank });
  expect(source.subject).not.toEqual(source.object);
  const subject = source.subject;
  expect(unparsed).toEqual([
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
      object: rdfLiteral(target),
    },
  ]);
}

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
      expectChildLinks(row.unparsed, "hi");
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
async function cappedRead(
  entry,
  manager,
  maxAxioms,
  limits = {},
  observeDiagnostics = false,
  dataFactory,
) {
  const { request, transport } = entry;
  const source = traversalSource(request, transport, [7], []);
  const options = {
    parsingMode: "compatible",
    loadAnnotationAxioms: request.loadAnnotationAxioms,
    maxAxioms,
    ...limits,
  };
  if (manager) {
    const owner = OWLManager.createOWLOntologyManager(
      dataFactory ? { ...java, dataFactory } : java,
    );
    const { ontology, documents } = observeDiagnostics
      ? await owner.loadOntologyGraphFromOntologyDocument(source, options)
      : {
          ontology: await owner.loadOntologyFromOntologyDocument(
            source,
            options,
          ),
        };
    const metadata = owner
      .getOntologyFormat(ontology)
      .getOntologyLoaderMetaData();
    return {
      ontology,
      unparsed: metadata.getUnparsedTriples(),
      diagnostics: documents?.[0].context.diagnostics,
    };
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
      dataFactory: dataFactory ?? new OWLDataFactory(java),
    });
    const { ontology, context } = await reader.translate(dataset, {
      configuration,
      documentIRI: request.documentIRI,
      baseIRI,
    });
    return {
      ontology,
      unparsed: context.loaderMetaData.getUnparsedTriples(),
      diagnostics: context.diagnostics,
    };
  } finally {
    dataset.release();
  }
}

async function capped(entry, manager, maxAxioms, limits) {
  return (await cappedRead(entry, manager, maxAxioms, limits)).ontology;
}

// Bind represented operands independently of current storage and of the
// canonical spelling used for redispatch. Trailing spaces are fixture bytes.
const reifiedClaims = [];
for (const field of ["onClass", "onDataRange"]) {
  const name = owl + field;
  for (const [suffix, values, target] of [
    ["", ":a, :b", "a"],
    ["-live", ":a, :b", "b"],
    ["-one", ":b", "a"],
  ])
    reifiedClaims.push([
      "1-" + field + suffix,
      `owl:${field} a owl:ObjectProperty, owl:DatatypeProperty . :s owl:${field} ${values} . ` +
        rootReifier(":s", "owl:" + field, ":" + target) +
        " ",
      [
        ax("Declaration", op(name)),
        ax("Declaration", dp(name)),
        [
          "OWLObjectPropertyAssertionAxiom",
          op(name),
          individual("s"),
          individual(target),
          [label("hi")],
        ],
      ],
    ]);
}
const daml = "http://www.daml.org/2001/03/daml+oil#";
for (const blank of [false, true])
  for (const canonical of [false, true]) {
    const source = canonical ? "owl:Thing" : "daml:Thing";
    const target = blank ? "_:x" : ":D";
    const expression = blank
      ? ["OWLObjectSomeValuesFrom", op("p"), cls("T")]
      : cls("D");
    reifiedClaims.push([
      "4-" + (blank ? "blank" : "named") + (canonical ? "-canonical" : ""),
      `@prefix daml: <${daml}>. ` +
        (blank
          ? "_:x a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :T . "
          : "") +
        `${source} rdfs:subClassOf ${target} . ` +
        rootReifier(source, "rdfs:subClassOf", target) +
        " ",
      [
        ...(canonical
          ? []
          : [ax("SubClassOf", cls(daml + "Thing"), expression)]),
        ["OWLSubClassOfAxiom", cls(owl + "Thing"), expression, [label("hi")]],
      ],
    ]);
  }

const rootSubclass =
  ":C rdfs:subClassOf :D . " + rootReifier(":C", "rdfs:subClassOf", ":D");
const detachedWarning = {
  code: "RDF_DETACHED_SUBCLASS_ANNOTATION",
  message: "A repeated restriction was matched to its asserted subclass axiom",
};
const recoveryClaims = [
  [
    "group-9-exact",
    rootSubclass + " ",
    [["OWLSubClassOfAxiom", cls("C"), cls("D"), [label("hi")]]],
    [],
  ],
];
for (const [id, operand, expression, warning] of [
  [
    "flat",
    "[a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :D]",
    ["OWLObjectSomeValuesFrom", op("p"), cls("D")],
    detachedWarning,
  ],
  [
    "repeated",
    "[a owl:Class; owl:unionOf (:D :E)]",
    ["OWLObjectUnionOf", [cls("D"), cls("E")]],
    {
      code: "RDF_REPEATED_CLASS_EXPRESSION_ANNOTATION",
      message: "A repeated class expression was matched to its asserted axiom",
      predicate: rdfs + "subClassOf",
    },
  ],
])
  recoveryClaims.push([
    "group-9-" + id,
    `:p a owl:ObjectProperty . :C rdfs:subClassOf ${operand} . ` +
      rootReifier(":C", "rdfs:subClassOf", operand) +
      " ",
    [
      ax("Declaration", op("p")),
      ["OWLSubClassOfAxiom", cls("C"), expression, [label("hi")]],
    ],
    [{ ...warning, severity: "warning", subject: iri("C")[1] }],
  ]);

const selfFields = "a owl:Restriction;owl:onProperty :p;owl:hasSelf true";
const selfTarget = "[" + selfFields + "]";
for (const [kind, asserted, target] of [
  ["detached", `:C rdfs:subClassOf ${selfTarget} . `, selfTarget],
  ["exact", `:C rdfs:subClassOf _:x . _:x ${selfFields} . `, "_:x"],
  ["recovered", "", selfTarget],
])
  recoveryClaims.push([
    "group-6-" + kind,
    asserted + rootReifier(":C", "rdfs:subClassOf", target) + " ",
    [
      [
        "OWLSubClassOfAxiom",
        cls("C"),
        ["OWLObjectHasSelf", op("p")],
        [label("hi")],
      ],
    ],
    kind === "detached"
      ? [{ ...detachedWarning, severity: "warning", subject: iri("C")[1] }]
      : [],
  ]);

function claimEntries(cases) {
  return explicitEntries(
    cases.map(([id, body]) => ({
      id,
      text: prefixes + body,
      format: "turtle",
    })),
  );
}
// Both released Turtle providers refuse reuse of completed object members
// by the later data reader. Independent heads still classify from their own
// first cells, and the shared data head remains compatible on its second use.
const disjointHeads = traversalInventory(
  ["shared-object", "shared-data", "separate-object"].map((id) => {
    const shared = id !== "separate-object";
    const members = shared ? "_:h" : "(:p :q)";
    return {
      id,
      format: "turtle",
      text:
        prefixes +
        (id === "shared-data"
          ? ":p a owl:DatatypeProperty . "
          : ":p a owl:ObjectProperty . ") +
        (shared ? "_:h rdf:first :p; rdf:rest (:q) . " : "") +
        `_:a a owl:AllDisjointProperties; owl:members ${members}; rdfs:label "one" . ` +
        `_:b a owl:AllDisjointProperties; owl:members ${members}; rdfs:label "two" . `,
    };
  }),
  [7],
).filter(({ mode }) => mode !== "default");

for (const observe of [observeDirect, observeManager])
  test.each(disjointHeads)(
    observe.name +
      " $request.id $request.format $transport $mode checks shared disjoint member compatibility",
    async (entry) => {
      const { id } = entry.request;
      const managed = observe === observeManager;
      if (id === "shared-object") {
        const refusal = {
          name: "OWLSyntaxError",
          code: "OWL_SYNTAX_ERROR",
          message: "Shared RDF list has incompatible property members",
        };
        await expect(cappedRead(entry, managed, 3)).rejects.toMatchObject(
          refusal,
        );
        const row = await observe(entry);
        expect(row.failure).toMatchObject({
          ...refusal,
          syntaxError: true,
          phase: "reconstruction",
        });
        if (managed) {
          expect(row.retained).toEqual([]);
          expect(row.issues).toEqual([]);
          expect(row.retry.issues).toEqual([]);
        }
        return;
      }
      const { ontology, unparsed } = await cappedRead(entry, managed, 3);
      const property = id === "shared-data" ? dp : op;
      const kind =
        id === "shared-data"
          ? "OWLDisjointDataPropertiesAxiom"
          : "OWLDisjointObjectPropertiesAxiom";
      const axioms = [...ontology.getAxioms()].map((a) =>
        a.toStructuralTuple(),
      );
      expect(axioms).toHaveLength(3);
      expect(axioms).toEqual(
        expect.arrayContaining([
          ax("Declaration", property("p")),
          ...["one", "two"].map((text) => [
            kind,
            [property("p"), property("q")],
            [label(text)],
          ]),
        ]),
      );
      expect(unparsed).toEqual([]);
    },
  );

for (const [family, kind, member] of [
  ["AllDifferent", "DifferentIndividuals", individual],
  ["AllDisjointClasses", "DisjointClasses", cls],
  ["AllDisjointProperties", "DisjointDataProperties", dp],
]) {
  const properties = family === "AllDisjointProperties";
  const fixture = {
    id: family,
    format: "turtle",
    text:
      prefixes +
      (properties
        ? ":z a owl:ObjectProperty . :a a owl:AnnotationProperty . "
        : "") +
      "_:h rdf:first :p; rdf:rest (:z :a :z) . " +
      ["one", "two", "one"]
        .map(
          (text, i) =>
            `_:r${i} a owl:${family}; owl:members _:h; rdfs:label "${text}" .`,
        )
        .join(" "),
  };
  for (const manager of [false, true])
    test.each(explicitEntries([fixture]))(
      (manager ? "manager" : "direct") +
        " $request.id $transport $mode preserves each shared owner's payload and member uses",
      async (entry) => {
        const cap = properties ? 4 : 2;
        const { ontology, diagnostics, unparsed } = await cappedRead(
          entry,
          manager,
          cap,
          {},
          true,
        );
        const values = [...ontology.getAxioms()].map((a) =>
          a.toStructuralTuple(),
        );
        expect(values).toHaveLength(cap);
        expect(values).toEqual(
          expect.arrayContaining(
            ["one", "two"].map((text) => [
              "OWL" + kind + "Axiom",
              ["a", "p", "z"].map(member),
              [label(text)],
            ]),
          ),
        );
        expect(unparsed).toEqual([]);
        const conflicts = properties
          ? [
              ["z", "object"],
              ["a", "annotation"],
              ["z", "object"],
            ]
          : [];
        expect(
          diagnostics
            .slice(1)
            .map((d) => [
              d.code,
              d.iri,
              d.existingCategories,
              d.requestedCategory,
            ]),
        ).toEqual(
          [0, 1, 2].flatMap(() =>
            conflicts.map(([name, role]) => [
              "RDF_PROPERTY_CATEGORY_REUSE",
              "urn:roles:" + name,
              [role],
              "data",
            ]),
          ),
        );
        await expect(cappedRead(entry, manager, cap - 1)).rejects.toMatchObject(
          {
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxAxioms",
            limit: cap - 1,
          },
        );
      },
    );
  test(
    family + " still calls the supplied operation at every owner",
    async () => {
      const operation = "getOWL" + kind + "Axiom";
      const calls = [];
      class Supplied extends OWLDataFactory {
        [operation](members, annotations) {
          calls.push([members.length, annotations[0].value.lexicalForm]);
          return super[operation](members, annotations);
        }
      }
      await cappedRead(
        explicitEntries([fixture])[0],
        false,
        4,
        {},
        false,
        new Supplied(java),
      );
      expect(calls.map(([length]) => length)).toEqual([4, 4, 4]);
      expect(calls.map(([, text]) => text).sort()).toEqual([
        "one",
        "one",
        "two",
      ]);
    },
  );
}

const represented = (owner, source, predicate, target, note = "hi") =>
  ` _:${owner} a owl:Axiom; owl:annotatedSource ${source};owl:annotatedProperty ${predicate};owl:annotatedTarget ${target};rdfs:label "${note}" . `;
const pairCases = [
  ["sameAs", "OWLSameIndividualAxiom"],
  ["differentFrom", "OWLDifferentIndividualsAxiom"],
].flatMap(([field, kind]) =>
  ["self", "asserted-self", "distinct", "bare"].map((mode) => {
    const target = mode === "distinct" ? ":t" : ":s";
    const asserted = mode === "asserted-self" || mode === "bare";
    return [
      field + "-" + mode,
      (asserted ? `:s owl:${field} :s . ` : "") +
        (mode === "bare" ? "" : represented("a", ":s", "owl:" + field, target)),
      field,
      kind,
      mode,
    ];
  }),
);
const pairEntries = claimEntries(pairCases);
for (const managed of [false, true]) {
  const route = managed ? "manager" : "direct";
  test.each(pairEntries)(
    route +
      " $request.id $transport $mode preserves the visited individual pair",
    async (entry) => {
      const [, , field, kind, mode] = pairCases.find(
        ([id]) => id === entry.request.id,
      );
      const distinct = mode === "distinct";
      const members = distinct
        ? [individual("s"), individual("t")]
        : [individual("s")];
      const expectedPair = [
        kind,
        members,
        mode === "bare" ? [] : [label("hi")],
      ];
      const { ontology, unparsed } = await cappedRead(entry, managed, 1);
      const axioms = [...ontology.getAxioms()];
      expect(axioms.map((a) => a.toStructuralTuple())).toEqual([expectedPair]);
      expect(unparsed).toEqual([]);
      if (!distinct) {
        expect(readSourceArity(axioms[0])).toEqual({
          field: "individuals",
          minimum: 2,
          originalCount: 2,
        });
        await expect(capped(entry, managed, 0)).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAxioms",
          limit: 0,
        });
      }

      const calls = [];
      const visits = [];
      const operation = "get" + kind;
      class PairFactory extends OWLDataFactory {
        getOWLNamedIndividual(...args) {
          const value = super.getOWLNamedIndividual(...args);
          visits.push(value.toStructuralTuple());
          return value;
        }
        [operation](values, annotations) {
          calls.push(values.map((value) => value.toStructuralTuple()));
          return super[operation](values, annotations);
        }
      }
      const supplied = cappedRead(
        entry,
        managed,
        1,
        {},
        false,
        new PairFactory(java),
      );
      if (!distinct) {
        await expect(supplied).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          predicate: owl + field,
          observed: 1,
        });
        expect(calls).toEqual([]);
      } else {
        const result = await supplied;
        expect(
          [...result.ontology.getAxioms()].map((a) => a.toStructuralTuple()),
        ).toEqual([expectedPair]);
        expect(calls).toEqual([members]);
      }
      expect(visits).toEqual([
        individual("s"),
        individual(distinct ? "t" : "s"),
      ]);
    },
  );
  test.each(["sameAs", "differentFrom"])(
    route + " preserves the supplied failure on a distinct owl:%s pair",
    async (field) => {
      const entry = pairEntries.find(
        ({ request }) => request.id === field + "-distinct",
      );
      const reason = new RangeError("supplied relation failed");
      const operation =
        "get" + pairCases.find(([, , name]) => name === field)[3];
      class RejectingFactory extends OWLDataFactory {
        [operation]() {
          throw reason;
        }
      }
      await expect(
        cappedRead(entry, managed, 1, {}, false, new RejectingFactory(java)),
      ).rejects.toBe(reason);
    },
  );
  test.each(
    claimEntries([
      [
        "annotation-return",
        ":s owl:sameAs :t . " + represented("ax", ":s", "owl:sameAs", ":t"),
      ],
    ]),
  )(
    route +
      " $transport $mode checks cancellation immediately after a payload annotation",
    async (entry) => {
      for (const abort of [true, false]) {
        const controller = new AbortController();
        const reason = new Error("stop at annotation");
        const calls = [];
        class ObservedFactory extends OWLDataFactory {
          getOWLAnnotation(...args) {
            const value = super.getOWLAnnotation(...args);
            calls.push("annotation");
            if (abort) controller.abort(reason);
            return value;
          }
          getOWLSameIndividualAxiom(...args) {
            calls.push(args[1]?.length ? "annotated" : "bare");
            if (controller.signal.aborted)
              throw new Error("later factory call");
            return super.getOWLSameIndividualAxiom(...args);
          }
        }
        const result = cappedRead(
          entry,
          managed,
          1,
          { signal: controller.signal },
          false,
          new ObservedFactory(java),
        );
        if (abort) {
          await expect(result).rejects.toBe(reason);
          expect(calls).toEqual(["bare", "annotation"]);
        } else {
          const { ontology, unparsed } = await result;
          expect(
            [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
          ).toEqual([
            [
              "OWLSameIndividualAxiom",
              [individual("s"), individual("t")],
              [label("hi")],
            ],
          ]);
          expect(unparsed).toEqual([]);
          expect(calls).toEqual(["bare", "annotation", "annotated"]);
        }
      }
    },
  );
}

const pendingLiterals = (n) =>
  ":C a owl:Class . _:s a owl:Annotation . " +
  Array.from({ length: n }, (_, i) =>
    represented("r" + i, "_:s", ":note", '"v"', "L" + i),
  ).join(" ");
const literalDrains = [
  ["pending-owned-target", pendingLiterals(3)],
  [
    "drained-literal-target",
    ':C a owl:Class . :n a owl:AnnotationProperty . :C :n "v" . ' +
      represented("a", ":C", ":n", '"v"'),
  ],
];
for (const observe of [observeDirect, observeManager])
  test.each(claimEntries(literalDrains))(
    observe.name +
      " $request.id $transport $mode drains only handled literal payloads",
    async (entry) => {
      const row = await observe(entry);
      const model = [ax("Declaration", cls("C"))];
      if (entry.request.id === "drained-literal-target") {
        const property = entity("AnnotationProperty", "n");
        model.push(ax("Declaration", property));
        if (entry.request.loadAnnotationAxioms)
          model.push([
            "OWLAnnotationAssertionAxiom",
            property,
            iri("C"),
            ["OWLLiteral", "v", "", string],
            [label("hi")],
          ]);
      }
      expect(row.failure).toBeNull();
      expect(row.axioms).toHaveLength(model.length);
      expect(row.axioms).toEqual(expect.arrayContaining(model));
      expect(row.unparsed).toEqual([]);
    },
  );
test("pending literal payload installation scales with actual annotations", async () => {
  for (const n of [32, 64, 128]) {
    const [entry] = claimEntries([["pending-annotations", pendingLiterals(n)]]);
    const add = StructuralSet.prototype.add;
    let inserts = 0;
    try {
      StructuralSet.prototype.add = function (value) {
        if (value?.kind === "OWLAnnotation") inserts++;
        return add.call(this, value);
      };
      const { ontology, unparsed } = await cappedRead(entry, false, 1);
      expect(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
      ).toEqual([ax("Declaration", cls("C"))]);
      expect(unparsed).toEqual([]);
    } finally {
      StructuralSet.prototype.add = add;
    }
    expect(inserts).toBeGreaterThanOrEqual(n);
    expect(inserts).toBeLessThanOrEqual(2 * n);
  }
});

const claimCases = [...reifiedClaims, ...recoveryClaims];
for (const observe of [observeDirect, observeManager])
  test.each(claimEntries(claimCases))(
    observe.name +
      " $request.id $transport $mode admits the represented statement",
    async (entry) => {
      const [, , model, warnings] = claimCases.find(
        ([id]) => id === entry.request.id,
      );
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toHaveLength(model.length);
      expect(row.axioms).toEqual(expect.arrayContaining(model));
      expect(row.unparsed).toEqual([]);
      if (warnings)
        expect(row.diagnostics).toEqual([
          {
            code: "RDF_DATASET_GRAPHS_MERGED",
            message: "RDF graph membership was removed by the merge policy",
            severity: "warning",
            sourceGraphCount: 1,
          },
          ...(entry.mode.startsWith("quiet") ? [] : warnings),
        ]);
    },
  );

const twoPayloads = [
  [
    "2-disjoint-union",
    "owl:disjointUnionOf",
    ["hi", "second"].map((text) => [
      "OWLDisjointUnionAxiom",
      cls("C"),
      [cls("B"), cls("D")],
      [label(text)],
    ]),
  ],
  [
    "2-union",
    "owl:unionOf",
    [
      ax("EquivalentClasses", [
        cls("C"),
        ["OWLObjectUnionOf", [cls("B"), cls("D")]],
      ]),
    ],
  ],
  [
    "1-intersection",
    "owl:intersectionOf",
    [
      ax("EquivalentClasses", [
        cls("C"),
        ["OWLObjectIntersectionOf", [cls("B"), cls("D")]],
      ]),
    ],
  ],
  [
    "2-complement",
    "owl:complementOf",
    [ax("EquivalentClasses", [cls("C"), ["OWLObjectComplementOf", cls("B")]])],
  ],
].map(([id, predicate, model]) => {
  const list = predicate !== "owl:complementOf";
  const target = list ? "_:h" : ":B";
  const first = rootReifier(":C", predicate, target);
  const second = first.replace("_:a ", "_:b ").replace('"hi"', '"second"');
  return [
    id,
    (list ? "_:h rdf:first :B; rdf:rest (:D) . " : "") +
      `:C ${predicate} ${target} . ${first} ${second} `,
    model,
  ];
});
for (const observe of [observeDirect, observeManager])
  test.each(claimEntries(twoPayloads))(
    observe.name + " $request.id $transport $mode settles both class payloads",
    async (entry) => {
      const [, , model] = twoPayloads.find(([id]) => id === entry.request.id);
      const managed = observe === observeManager;
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.unparsed).toEqual([]);
      expect(row.axioms).toHaveLength(model.length);
      expect(row.axioms).toEqual(expect.arrayContaining(model));
      const { ontology, unparsed } = await cappedRead(
        entry,
        managed,
        model.length,
      );
      expect(unparsed).toEqual([]);
      expect(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
      ).toEqual(row.axioms);
      if (model.length === 2)
        await expect(capped(entry, managed, 1)).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAxioms",
          limit: 1,
        });
    },
  );

const damlPrefix = `@prefix daml: <${daml}>. `;
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const aliasSourceCases = [
  [
    "3-legacy",
    damlPrefix +
      ':C rdfs:subClassOf :D . _:a a owl:Axiom; rdf:subject daml:Thing,owl:Thing; rdf:predicate rdfs:subClassOf; rdf:object :D; rdfs:label "hi" . ',
    rdf + "subject",
  ],
  [
    "3-negative",
    damlPrefix +
      "[] a owl:NegativePropertyAssertion; owl:sourceIndividual owl:Thing,daml:Thing; owl:assertionProperty :p;owl:targetIndividual :o . ",
    owl + "sourceIndividual",
  ],
];
const repeatedSources = aliasSourceCases.map(([id, body]) => [
  id + "-repeat",
  body.replace(
    /daml:Thing,owl:Thing|owl:Thing,daml:Thing/,
    "owl:Thing,owl:Thing",
  ),
]);
for (const observe of [observeDirect, observeManager]) {
  test.each(claimEntries(aliasSourceCases))(
    observe.name +
      " $request.id $transport $mode counts distinct authored sources",
    async (entry) => {
      const [, , predicate] = aliasSourceCases.find(
        ([id]) => id === entry.request.id,
      );
      await expect(
        capped(entry, observe === observeManager, 4),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate,
        observed: 2,
      });
    },
  );
  test.each(
    claimEntries([
      ...repeatedSources,
      [
        "3-overload",
        '[] a owl:NegativePropertyAssertion; owl:sourceIndividual :s; owl:assertionProperty :p; owl:targetValue "text"; owl:targetIndividual :o .',
      ],
    ]),
  )(
    observe.name +
      " $request.id $transport $mode separates repeated sources from overloads",
    async (entry) => {
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      const overload = entry.request.id === "3-overload";
      const model =
        entry.request.id === "3-legacy-repeat"
          ? [
              ax("SubClassOf", cls("C"), cls("D")),
              [
                "OWLSubClassOfAxiom",
                cls(owl + "Thing"),
                cls("D"),
                [label("hi")],
              ],
            ]
          : [
              ax(
                "NegativeObjectPropertyAssertion",
                op("p"),
                individual(overload ? "s" : owl + "Thing"),
                individual("o"),
              ),
            ];
      expect(row.axioms).toHaveLength(model.length);
      expect(row.axioms).toEqual(expect.arrayContaining(model));
      expect(row.unparsed).toEqual(
        overload
          ? [
              {
                subject: { termType: "BlankNode", value: expect.any(String) },
                predicate: named(owl + "targetValue"),
                object: rdfLiteral("text"),
              },
            ]
          : [],
      );
    },
  );
}

// Nested relationship lookup uses the converted source. The two asserted
// subclass axioms still have their own distinct reifier subjects.
const aliasChildren = [false, true].map((both) => [
  both ? "2-both" : "2-only",
  damlPrefix +
    ":C rdfs:subClassOf :D . " +
    (both ? ":E rdfs:subClassOf :F . " : "") +
    rootReifier(":C", "rdfs:subClassOf", ":D").replace("_:a ", "daml:Thing ") +
    " " +
    (both
      ? rootReifier(":E", "rdfs:subClassOf", ":F").replace(
          "_:a ",
          "owl:Thing ",
        ) + " "
      : "") +
    nestedOwner("n", "inner").replace(
      "annotatedSource _:a",
      "annotatedSource daml:Thing",
    ) +
    " ",
]);
for (const managed of [false, true])
  test.each(claimEntries(aliasChildren))(
    (managed ? "manager" : "direct") +
      " $request.id $transport $mode retains converted nested ownership",
    async (entry) => {
      const both = entry.request.id === "2-both";
      const atDepth = (maxAnnotationDepth) =>
        cappedRead(entry, managed, 2, { maxAnnotationDepth });
      if (both)
        await expect(atDepth(0)).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAnnotationDepth",
          limit: 0,
          observed: 1,
        });
      const { ontology, unparsed } = await atDepth(both ? 1 : 0);
      const expectedModel = [
        ["OWLSubClassOfAxiom", cls("C"), cls("D"), [label("hi")]],
      ];
      if (both)
        expectedModel.push([
          "OWLSubClassOfAxiom",
          cls("E"),
          cls("F"),
          [label("hi", [inner])],
        ]);
      const actual = [...ontology.getAxioms()].map((a) =>
        a.toStructuralTuple(),
      );
      expect(actual).toHaveLength(expectedModel.length);
      expect(actual).toEqual(expect.arrayContaining(expectedModel));
      const subject = unparsed[0]?.subject;
      expect(subject).toMatchObject({ termType: "BlankNode" });
      expect(unparsed).toEqual([
        {
          subject,
          predicate: named(owl + "annotatedSource"),
          object: named(owl + "Thing"),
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
        ...(both
          ? []
          : [
              {
                subject,
                predicate: named(rdfs + "comment"),
                object: rdfLiteral("inner"),
              },
            ]),
      ]);
    },
  );

const ambiguousSource =
  rootSubclass.replace("annotatedSource :C", "annotatedSource :C, :X") + " ";
const nestedSubclass = rootSubclass + nestedOwner("b", "inner");
const unmatchedChild =
  rootReifier(":C", "rdfs:subClassOf", "[a owl:Class; owl:unionOf (:D :E)]") +
  " " +
  nestedOwner("n", "inner") +
  " ";
const incompleteChild = unmatchedChild.replace(
  'owl:annotatedTarget "hi"; ',
  "",
);
for (const observe of [observeDirect, observeManager])
  test.each(claimEntries([["4-valid", unmatchedChild]]))(
    observe.name +
      " $request.id $transport $mode leaves the unmatched reifier unclaimed",
    async (entry) => {
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual([]);
      expect(row.unparsed).toHaveLength(10);
      const owner = row.unparsed.find(
        ({ predicate }) => predicate.value === rdf + "type",
      ).subject;
      const child = row.unparsed.find(
        ({ predicate }) => predicate.value === rdfs + "comment",
      ).subject;
      const expression = row.unparsed.find(
        ({ predicate }) => predicate.value === owl + "unionOf",
      ).subject;
      const blank = { termType: "BlankNode", value: expect.any(String) };
      expect([owner, child, expression]).toEqual([blank, blank, blank]);
      expect(new Set([owner.value, child.value, expression.value]).size).toBe(
        3,
      );
      const edge = (subject, predicate, object) => ({
        subject,
        predicate: named(predicate),
        object,
      });
      expect(row.unparsed).toEqual(
        expect.arrayContaining([
          edge(expression, owl + "unionOf", blank),
          edge(owner, rdf + "type", named(owl + "Axiom")),
          edge(owner, owl + "annotatedSource", named(iri("C")[1])),
          edge(owner, owl + "annotatedProperty", named(rdfs + "subClassOf")),
          edge(owner, owl + "annotatedTarget", expression),
          edge(owner, rdfs + "label", rdfLiteral("hi")),
          edge(child, owl + "annotatedSource", owner),
          edge(child, owl + "annotatedProperty", named(rdfs + "label")),
          edge(child, owl + "annotatedTarget", rdfLiteral("hi")),
          edge(child, rdfs + "comment", rdfLiteral("inner")),
        ]),
      );
    },
  );
const reifierFields = [
  ["4-unmatched", incompleteChild, "annotatedTarget", 0],
  [
    "4-unrelated",
    incompleteChild + "[] a owl:AllDifferent; owl:members (:a :b) .",
    "annotatedTarget",
    0,
  ],
  [
    "5-missing-source",
    rootSubclass.replace("owl:annotatedSource :C; ", "") + " ",
  ],
  ["5-ambiguous-source", ambiguousSource, "annotatedSource", 2],
  [
    "5-ambiguous-authored-aliases",
    "@prefix daml: <http://www.daml.org/2001/03/daml+oil#>. " +
      rootSubclass.replace(
        "annotatedSource :C",
        "annotatedSource daml:Thing, owl:Thing",
      ),
    "annotatedSource",
    2,
  ],
  [
    "5-ambiguous-with-rule",
    ambiguousSource +
      " @prefix swrl: <http://www.w3.org/2003/11/swrl#>. _:r a swrl:Imp; swrl:body rdf:nil; swrl:head rdf:nil .",
    "annotatedSource",
    2,
  ],
  [
    "6-missing",
    nestedSubclass.replace('owl:annotatedTarget "hi"; ', ""),
    "annotatedTarget",
    0,
  ],
  [
    "6-multiple",
    nestedSubclass.replace(
      'annotatedTarget "hi"',
      'annotatedTarget "hi", "bad"',
    ),
    "annotatedTarget",
    2,
  ],
  [
    "6-blank",
    nestedSubclass.replace(
      "annotatedProperty rdfs:label",
      "annotatedProperty _:p",
    ),
    "annotatedProperty",
  ],
  [
    "6-missing-property",
    nestedSubclass.replace("owl:annotatedProperty rdfs:label; ", ""),
    "annotatedProperty",
    0,
  ],
  [
    "6-multiple-properties",
    nestedSubclass.replace(
      "annotatedProperty rdfs:label",
      "annotatedProperty rdfs:label, rdfs:comment",
    ),
    "annotatedProperty",
    2,
  ],
];
for (const observe of [observeDirect, observeManager])
  test.each(claimEntries(reifierFields))(
    observe.name +
      " $request.id $transport $mode validates authored reifier fields before claim",
    async (entry) => {
      const [, , field, count] = reifierFields.find(
        ([id]) => id === entry.request.id,
      );
      if (field) {
        await expect(
          capped(entry, observe === observeManager, 8),
        ).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          ...(count === undefined
            ? { message: expect.stringMatching(/IRI/) }
            : { predicate: owl + field, observed: count }),
        });
        return;
      }
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual([ax("SubClassOf", cls("C"), cls("D"))]);
      const subject = row.unparsed[0]?.subject;
      expect(subject).toMatchObject({ termType: "BlankNode" });
      expect(row.unparsed).toEqual([
        {
          subject,
          predicate: named(owl + "annotatedTarget"),
          object: named(iri("D")[1]),
        },
        {
          subject,
          predicate: named(owl + "annotatedProperty"),
          object: named(rdfs + "subClassOf"),
        },
        {
          subject,
          predicate: named("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
          object: named(owl + "Axiom"),
        },
        { subject, predicate: named(rdfs + "label"), object: rdfLiteral("hi") },
      ]);
    },
  );

const nestedTargets = [
  ["7-hi", nestedSubclass],
  [
    "7-other",
    nestedSubclass.replace('annotatedTarget "hi"', 'annotatedTarget "other"'),
  ],
];
for (const observe of [observeDirect, observeManager])
  test.each(claimEntries(nestedTargets))(
    observe.name +
      " $request.id $transport $mode charges only actual attachment depth",
    async (entry) => {
      const matches = entry.request.id === "7-hi";
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual([
        [
          "OWLSubClassOfAxiom",
          cls("C"),
          cls("D"),
          [label("hi", matches ? [inner] : [])],
        ],
      ]);
      expectChildLinks(row.unparsed, matches ? "hi" : "other");
      const atDepth = (maxAnnotationDepth) =>
        cappedRead(entry, observe === observeManager, 1, {
          maxAnnotationDepth,
        });
      if (matches)
        await expect(atDepth(0)).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAnnotationDepth",
          limit: 0,
          observed: 1,
        });
      const { ontology, unparsed } = await atDepth(matches ? 1 : 0);
      expectChildLinks(unparsed, matches ? "hi" : "other");
      expect(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
      ).toEqual(row.axioms);
    },
  );

const mergeNotice = {
  code: "RDF_DATASET_GRAPHS_MERGED",
  message: "RDF graph membership was removed by the merge policy",
  severity: "warning",
  sourceGraphCount: 1,
};
const tailNotice = {
  code: "RDF_LIST_NON_NIL_TERMINATOR",
  message: "A legacy RDF list ended at an unstructured IRI instead of rdf:nil",
  severity: "warning",
  terminator: iri("end")[1],
};
// A recovery in branch A can correspond only to another recovery in A.
function singletonIntersection(order, recovered) {
  const children = order.map(
    (name) =>
      `[owl:unionOf [rdf:first :${name}; rdf:rest ${recovered.includes(name) ? ":end" : "rdf:nil"}]]`,
  );
  return "a owl:Class; owl:intersectionOf (" + children.join(" ") + ")";
}
const singletonPairs = [
  ["crossed", "B", 2],
  ["corresponding", "A", 1],
  ["overlapping", "AB", 2],
].flatMap(([kind, recovered, count]) =>
  [false, true].map((swapped) => [
    "group-5-" + kind + (swapped ? "-swapped" : ""),
    "_:x " +
      singletonIntersection(["A", "B"], "A") +
      "; owl:equivalentClass _:y . _:y " +
      singletonIntersection(swapped ? ["B", "A"] : ["A", "B"], recovered) +
      " . ",
    count,
  ]),
);
for (const observe of [observeDirect, observeManager])
  test.each(claimEntries(singletonPairs))(
    observe.name +
      " $request.id $transport $mode pairs only corresponding typed singleton children",
    async (entry) => {
      const [, , count] = singletonPairs.find(
        ([id]) => id === entry.request.id,
      );
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual([
        ax("EquivalentClasses", [
          [
            "OWLObjectIntersectionOf",
            [
              ["OWLObjectUnionOf", [cls("A")]],
              ["OWLObjectUnionOf", [cls("B")]],
            ],
          ],
        ]),
      ]);
      expect(row.unparsed).toEqual([]);
      expect(row.diagnostics).toEqual([
        mergeNotice,
        ...(entry.mode.startsWith("quiet")
          ? []
          : Array(count).fill(tailNotice)),
      ]);
    },
  );

function duplicateSingleton(width) {
  const parts = Array.from(
    { length: width },
    (_, i) => "[a owl:Class; owl:complementOf :M" + i + "]",
  );
  const payload = rootReifier("_:shared", "owl:equivalentClass", "_:shared");
  return (
    "_:shared a owl:Class; owl:equivalentClass _:shared; owl:intersectionOf (" +
    parts.join(" ") +
    ") . " +
    parts.map((_, i) => payload.replace("_:a ", "_:r" + i + " ") + " ").join("")
  );
}

for (const managed of [false, true])
  test.each(["string", "stream"])(
    (managed ? "manager" : "direct") +
      " %s bounds duplicate singleton effect visits at cap one",
    async (transport) => {
      const counts = [];
      for (const width of [32, 64, 128]) {
        const entry = claimEntries([
          ["2-effects", duplicateSingleton(width)],
        ]).find(
          (item) => item.transport === transport && item.mode === "compatible",
        );
        const add = Set.prototype.add;
        let visits = 0;
        let result;
        try {
          // Ordinary dependency installation calibrates the counter even
          // when replay skips an already published graph.
          Set.prototype.add = function (value) {
            if (
              value?.dependencies instanceof Set &&
              value.tails instanceof Set &&
              Array.isArray(value.sequence)
            )
              visits++;
            return add.call(this, value);
          };
          result = await cappedRead(
            entry,
            managed,
            1,
            { collectWarnings: true },
            true,
          );
        } finally {
          Set.prototype.add = add;
        }
        expect(visits).toBeGreaterThanOrEqual(width);
        counts.push(visits);
        const axioms = [...result.ontology.getAxioms()].map((a) =>
          a.toStructuralTuple(),
        );
        const members = Array.from({ length: width }, (_, i) => [
          "OWLObjectComplementOf",
          cls("M" + i),
        ]);
        expect(axioms).toEqual([
          [
            "OWLEquivalentClassesAxiom",
            [["OWLObjectIntersectionOf", expect.arrayContaining(members)]],
            [label("hi")],
          ],
        ]);
        expect(axioms[0][1][0][1]).toHaveLength(width);
        expect(result.unparsed).toEqual([]);
        expect(result.diagnostics).toEqual([mergeNotice]);
      }
      for (let i = 1; i < counts.length; i++)
        expect(counts[i]).toBeLessThanOrEqual(2 * counts[i - 1] + 8);
    },
  );

const eagerList =
  ":q a owl:ObjectProperty . _:h rdf:first :B; rdf:rest rdf:nil . _:s owl:unionOf _:h; owl:onProperty :q; owl:allValuesFrom :A . ";
const secondUse =
  "_:t owl:unionOf _:h; owl:onProperty :q; owl:allValuesFrom :A . ";
const crossedTail =
  "_:tail rdf:first :M; rdf:rest rdf:nil . _:l rdf:first :L; rdf:rest _:tail . _:r rdf:first :R; rdf:rest _:tail . ";
const listRejected = new Map([
  [
    "conflict-first-use",
    [
      eagerList + secondUse + "_:h rdf:first :Bad . :D rdfs:subClassOf _:s .",
      "first",
      2,
    ],
  ],
  [
    "conflict-shared-use",
    [
      eagerList + secondUse + "_:h rdf:first :Bad . :D rdfs:subClassOf _:t .",
      "first",
      2,
    ],
  ],
  [
    "conflict-nested-use",
    [
      eagerList
        .replace("rdf:first :B", "rdf:first _:x")
        .replace(
          "_:s owl:unionOf",
          "_:x owl:unionOf _:t . _:t rdf:first :C; rdf:rest rdf:nil . _:s owl:unionOf",
        ) + "_:t rdf:first :Bad . :D owl:unionOf _:h .",
      "first",
      2,
    ],
  ],
  [
    "crossing-plural",
    [
      crossedTail +
        ":C rdfs:subClassOf [owl:onProperties _:l] . :D owl:unionOf _:r .",
      "Shared or crossed RDF list tails",
      null,
    ],
  ],
  [
    "crossing-rule",
    [
      "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable. :a a swrl:ClassAtom; swrl:classPredicate :C; swrl:argument1 :v. _:r a swrl:Imp; swrl:body [rdf:first :a; rdf:rest _:end]. _:end rdf:first :a; rdf:rest rdf:nil . :D owl:unionOf [rdf:first :X; rdf:rest _:end] .",
      "Shared or crossed RDF list tails",
      null,
    ],
  ],
  [
    "small-different",
    ["[] a owl:AllDifferent; owl:distinctMembers (:a) .", "distinctMembers", 1],
  ],
  [
    "empty-disjoint",
    ["[] a owl:AllDisjointClasses; owl:members () .", "members", 0],
  ],
]);

for (const observe of [observeDirect, observeManager])
  test.each(
    explicitEntries(
      [...listRejected].map(([id, [body]]) => ({
        id,
        format: "turtle",
        text: prefixes + body,
      })),
    ),
  )(
    observe.name + " $request.id $transport $mode validates physical list use",
    async (entry) => {
      const [, message, observed] = listRejected.get(entry.request.id);
      const row = await observe(entry);
      expect(row.failure).toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        phase: "reconstruction",
      });
      expect(row.failure.message).toContain(message);
      if (observed !== null && observe === observeDirect)
        expect(row.failure.observed).toBe(observed);
    },
  );

const warnedList = eagerList.replace("rdf:rest rdf:nil", "rdf:rest :end");
const warnCases = explicitEntries(
  [false, true].map((used) => ({
    id: used ? "accepted-list-effect" : "unused-list-effect",
    format: "turtle",
    text:
      prefixes +
      warnedList +
      (used ? ":D owl:unionOf _:h . " : "") +
      ":B rdf:value :v .",
  })),
);

for (const observe of [observeDirect, observeManager])
  test.each(warnCases)(
    observe.name +
      " $request.id $transport $mode publishes list effects only on acceptance",
    async (entry) => {
      const used = entry.request.id === "accepted-list-effect";
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms.map((axiom) => axiom[0])).toEqual(
        used
          ? ["OWLDeclarationAxiom", "OWLEquivalentClassesAxiom"]
          : ["OWLDeclarationAxiom"],
      );
      expect(row.unparsed).toEqual([
        {
          subject: named("urn:roles:B"),
          predicate: named("http://www.w3.org/1999/02/22-rdf-syntax-ns#value"),
          object: named("urn:roles:v"),
        },
      ]);
      expect(row.diagnostics.map(({ code }) => code)).toEqual([
        "RDF_DATASET_GRAPHS_MERGED",
        ...(used
          ? ["RDF_LIST_NON_NIL_TERMINATOR", "RDF_UNCONSUMED_OWL_TRIPLE"]
          : ["RDF_UNCONSUMED_TRIPLE"]),
      ]);
      if (used) expect(row.diagnostics[1].terminator).toBe("urn:roles:end");
    },
  );

const emptyBoolean = explicitEntries([
  {
    id: "reused-empty-boolean",
    format: "turtle",
    text:
      prefixes +
      "_:x owl:unionOf () . :C rdfs:subClassOf _:x . :D rdfs:subClassOf _:x .",
  },
]);
for (const managed of [false, true])
  test.each(emptyBoolean)(
    `${managed ? "manager" : "direct"} $transport $mode charges no nonexistent Boolean member`,
    async (entry) => {
      const ontology = await capped(entry, managed, 2, {
        maxExpressionDepth: 0,
      });
      expect(
        [...ontology.getAxioms()].map((axiom) => axiom.toStructuralTuple()),
      ).toEqual([
        ax(
          "SubClassOf",
          cls("C"),
          cls("http://www.w3.org/2002/07/owl#Nothing"),
        ),
        ax(
          "SubClassOf",
          cls("D"),
          cls("http://www.w3.org/2002/07/owl#Nothing"),
        ),
      ]);
    },
  );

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
test.each([
  "hasKey",
  "disjointUnionOf",
  "unionOf",
  "intersectionOf",
  "propertyChainAxiom",
])(
  "shared %s projections retain each current owner and payload",
  async (field) => {
    const body =
      "_:cells rdf:first :A; rdf:rest (:B) . " +
      [":First", ":Second"]
        .map(
          (owner, index) =>
            owner +
            " owl:" +
            field +
            " _:cells . " +
            ["alpha", "beta", "alpha"]
              .map(
                (label, i) =>
                  " _:visit" +
                  index +
                  "_" +
                  i +
                  " a owl:Axiom; owl:annotatedSource " +
                  owner +
                  "; owl:annotatedProperty owl:" +
                  field +
                  '; owl:annotatedTarget _:cells; rdfs:label "' +
                  label +
                  '" . ',
              )
              .join(""),
        )
        .join("");
    const labelled =
      field === "hasKey" ||
      field === "disjointUnionOf" ||
      field === "propertyChainAxiom";
    const count = labelled ? 4 : 2;
    for (const loadAnnotationAxioms of [true, false]) {
      const manager = OWLManager.createOWLOntologyManager(java);
      const ontology = await manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(prefixes + body, {
          format: OWLDocumentFormats.TURTLE,
        }),
        { ...java, loadAnnotationAxioms, maxAxioms: count },
      );
      const axioms = [...ontology.getAxioms()];
      expect(axioms).toHaveLength(count);
      for (const name of ["First", "Second"]) {
        const selected = axioms.filter((a) =>
          JSON.stringify(a.toStructuralTuple()).includes("urn:roles:" + name),
        );
        expect(
          selected
            .map((a) => a.annotations.map((note) => note.value.lexicalForm))
            .sort(),
        ).toEqual(labelled ? [["alpha"], ["beta"]] : [[]]);
      }
      expect(
        manager
          .getOntologyFormat(ontology)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples(),
      ).toEqual([]);
    }
  },
);

const intersectionModel = [
  "OWLEquivalentClassesAxiom",
  [cls("S"), ["OWLObjectIntersectionOf", [cls("A"), cls("B")]]],
  [label("x")],
];
const markerNamespaces = {
  rdf,
  daml: "http://www.daml.org/2001/03/daml+oil#",
  owl11: "http://www.w3.org/2006/12/owl11#",
  owl2: "http://www.w3.org/2006/12/owl2#",
};
function intersectionXml(base, copy) {
  function expression(markers) {
    const list =
      markers === "collection"
        ? '<owl:intersectionOf rdf:parseType="Collection"><rdf:Description rdf:about="urn:roles:A"/><rdf:Description rdf:about="urn:roles:B"/></owl:intersectionOf>'
        : `<owl:intersectionOf><rdf:Description>${markers}<rdf:first rdf:resource="urn:roles:A"/>
      <rdf:rest><rdf:Description>${markers}<rdf:first rdf:resource="urn:roles:B"/>
      <rdf:rest rdf:resource="${rdf}nil"/></rdf:Description></rdf:rest></rdf:Description></owl:intersectionOf>`;
    return `<owl:Class>${list}</owl:Class>`;
  }
  return `<rdf:RDF xmlns:owl="${owl}" xmlns:rdfs="${rdfs}" ${Object.entries(
    markerNamespaces,
  )
    .map(([prefix, iri]) => `xmlns:${prefix}="${iri}"`)
    .join(" ")}>
    <rdf:Description rdf:about="urn:roles:S"><owl:equivalentClass>${expression(base)}</owl:equivalentClass></rdf:Description>
    <owl:Axiom><owl:annotatedSource rdf:resource="urn:roles:S"/>
      <owl:annotatedProperty rdf:resource="${owl}equivalentClass"/>
      <owl:annotatedTarget>${expression(copy)}</owl:annotatedTarget>
      <rdfs:label rdf:datatype="http://www.w3.org/2001/XMLSchema#string">x</rdfs:label>
    </owl:Axiom></rdf:RDF>`;
}
const listMarker = `<rdf:type rdf:resource="${rdf}List"/>`;
const intersections = [
  ["collection", "collection", "collection"],
  ["plain", "", ""],
  ["base", listMarker, ""],
  ["copy", "", listMarker],
].map(([id, base, copy]) => ({
  id,
  format: "rdfxml",
  text: intersectionXml(base, copy),
}));
for (const observe of [observeDirect, observeManager])
  test.each(
    traversalInventory(intersections).filter(
      ({ mode, request }) =>
        mode !== "default" &&
        (observe === observeManager || request.format !== "auto"),
    ),
  )(
    observe.name +
      " $request.id $request.format $mode $transport settles a copied intersection",
    async (entry) => {
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual([intersectionModel]);
      expect(row.unparsed).toEqual([]);
    },
  );

// Released Java keeps the typed label for every folded marker, in either order.
for (const predicate of Object.keys(markerNamespaces))
  test.each(["rdf", "owl11", "owl2"])(
    predicate + ":type %s:List folds before matching a copied class",
    async (object) => {
      const marker = `<${predicate}:type rdf:resource="${markerNamespaces[object]}List"/>`;
      for (const fields of new Set([
        marker,
        marker + marker,
        marker + listMarker,
        listMarker + marker,
      ])) {
        const [entry] = explicitXmlEntriesForMarker(fields);
        const row = await observeManager(entry);
        expect(row.failure).toBeNull();
        expect(row.axioms).toEqual([intersectionModel]);
        expect(row.unparsed).toEqual([]);
      }
    },
  );
function explicitXmlEntriesForMarker(fields) {
  return traversalInventory([
    { id: "folded", format: "rdfxml", text: intersectionXml("", fields) },
  ]).filter(
    ({ mode, request }) => mode === "compatible" && request.format === "rdfxml",
  );
}

const markedTurtle = [
  ["shared", "_:base", ""],
  ["detached", "_:copy", "_:copy a owl:Class; owl:intersectionOf (:A :B) ."],
].map(([id, target, definition]) => ({
  id,
  format: "turtle",
  text:
    prefixes +
    `
  :S owl:equivalentClass _:base .
  _:base a owl:Class; owl:intersectionOf [ a rdf:List; rdf:first :A; rdf:rest (:B) ] .
  ${definition}
  [] a owl:Axiom; owl:annotatedSource :S; owl:annotatedProperty owl:equivalentClass;
     owl:annotatedTarget ${target}; rdfs:label "x"^^xsd:string .`,
}));
for (const manager of [true, false])
  test.each(explicitEntries(markedTurtle))(
    (manager ? "manager" : "direct") +
      " $request.id $transport $mode counts marked cells at the list boundary",
    async (entry) => {
      const { ontology, unparsed } = await cappedRead(entry, manager, 1, {
        maxRdfListLength: 2,
      });
      expect(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
      ).toEqual([intersectionModel]);
      expect(unparsed).toEqual([]);
      await expect(
        cappedRead(entry, manager, 1, { maxRdfListLength: 1 }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxRdfListLength",
        limit: 1,
        observed: 2,
      });
    },
  );
test("a supplied DatasetCore preserves the marked base and settles its copy", async () => {
  const { DatasetCore } = await import("../rdfjs/datasetCore.js");
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    parsingMode: "compatible",
  });
  const [entry] = explicitEntries([markedTurtle[1]]);
  const { dataset } = await createTurtleSyntaxAdapter().parse(
    traversalSource(entry.request, "string", [7], []),
    configuration,
  );
  try {
    const supplied = new DatasetCore(dataset);
    const reader = new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory(java),
    });
    const { ontology, context } = await reader.translate(supplied, {
      configuration,
      documentIRI: entry.request.documentIRI,
    });
    expect([...ontology.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
      [intersectionModel],
    );
    expect(context.loaderMetaData.getUnparsedTriples()).toEqual([]);
    expect(
      [...supplied].filter((q) => q.object.value === rdf + "List"),
    ).toHaveLength(1);
  } finally {
    dataset.release();
  }
});

test.each([
  ["shared copy", ":Other owl:equivalentClass _:copy ."],
  [
    "ambiguous base",
    ":S owl:equivalentClass [a owl:Class; owl:intersectionOf (:A :B)] .",
  ],
  ["second constructor", "_:copy owl:complementOf :C ."],
])("a marked intersection leaves a %s unclaimed", async (id, extra) => {
  const [entry] = explicitEntries([
    { id, format: "turtle", text: markedTurtle[1].text + " " + extra },
  ]);
  for (const observe of [observeManager, observeDirect]) {
    const row = await observe(entry);
    expect(row.failure).toBeNull();
    expect(row.axioms).toContainEqual([...intersectionModel.slice(0, 2), []]);
    expect(row.unparsed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ predicate: named(owl + "annotatedTarget") }),
        expect.objectContaining({
          predicate: named(rdfs + "label"),
          object: rdfLiteral("x"),
        }),
      ]),
    );
  }
});

function chainCopy(payload, target = "(:q :p)", owner = "[]", source = ":z") {
  return `${owner} a owl:Axiom; owl:annotatedSource ${source}; owl:annotatedProperty owl:propertyChainAxiom;
    owl:annotatedTarget ${target}; ${payload} . `;
}
const repeatedHeads = ":z owl:propertyChainAxiom (:q :p), (:q :p) . ";
const hiCopy = chainCopy('rdfs:label "hi"');

function chainXml(count) {
  const members =
    '<rdf:Description rdf:about="urn:roles:q"/><rdf:Description rdf:about="urn:roles:p"/>';
  return `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}" xmlns:rdfs="${rdfs}">
    <rdf:Description rdf:about="urn:roles:z">
    ${`<owl:propertyChainAxiom rdf:parseType="Collection">${members}</owl:propertyChainAxiom>`.repeat(count)}
    </rdf:Description>
    <owl:Axiom><owl:annotatedSource rdf:resource="urn:roles:z"/>
    <owl:annotatedProperty rdf:resource="${owl}propertyChainAxiom"/>
    <owl:annotatedTarget rdf:parseType="Collection">${members}</owl:annotatedTarget>
    <rdfs:label>hi</rdfs:label></owl:Axiom></rdf:RDF>`;
}

function redirectedChainXml(before, after, target, drain = false) {
  const assertions = (heads) =>
    heads
      .map((head) => `<owl:propertyChainAxiom rdf:nodeID="${head}"/>`)
      .join("");
  return `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}" xmlns:rdfs="${rdfs}">
    ${
      drain
        ? `<rdf:Description rdf:about="${owl}propertyChainAxiom">
      <rdfs:subPropertyOf rdf:resource="${rdfs}label"/>
    </rdf:Description>`
        : ""
    }
    <rdf:Description rdf:about="urn:roles:z">
      ${assertions(before)}
      ${
        drain
          ? `<owl:sourceIndividual rdf:resource="urn:roles:i"/>
      <owl:assertionProperty rdf:resource="urn:roles:d"/>
      <owl:targetValue>v</owl:targetValue>
      <rdf:type rdf:resource="http://www.w3.org/2006/12/owl11#NegativeDataPropertyAssertion"/>`
          : ""
      }
      <rdf:type rdf:resource="http://www.w3.org/2003/11/swrl#Imp"/>
      ${after.length && !drain ? '<owl:inverseOf rdf:resource="urn:roles:r"/>' : ""}
      ${assertions(after)}
    </rdf:Description>
    ${[...new Set([...before, ...after, target])]
      .map(
        (head) =>
          `<rdf:Description rdf:nodeID="${head}"><rdf:first rdf:resource="urn:roles:q"/>
        <rdf:rest rdf:parseType="Collection"><rdf:Description rdf:about="urn:roles:p"/></rdf:rest>
      </rdf:Description>`,
      )
      .join("")}
    <owl:Axiom><owl:annotatedSource rdf:resource="urn:roles:z"/>
    <owl:annotatedProperty rdf:resource="${owl}propertyChainAxiom"/>
    <owl:annotatedTarget rdf:nodeID="${target}"/>
    <rdfs:label>hi</rdfs:label></owl:Axiom></rdf:RDF>`;
}

for (const observe of [observeDirect, observeManager])
  test.each([
    ["after", [], ["a", "b"], "copy", false],
    ["before", ["a", "b"], [], "copy", true],
    ["mixed", ["a"], ["b"], "copy", true],
    ["repeated", ["a"], ["a", "b"], "copy", true],
    ["unique", [], ["a"], "copy", true],
    ["exact", [], ["a", "b"], "a", true],
  ])(
    observe.name + " checks XML chain owner across rule redirection (%s)",
    async (id, before, after, target, recovered) => {
      const text = redirectedChainXml(before, after, target);
      const row = await observe(
        traversalInventory([{ id, format: "rdfxml", text }]).find(
          ({ request, mode, transport }) =>
            request.format === "rdfxml" &&
            mode === "compatible" &&
            transport === "string",
        ),
      );
      expect(row.failure).toBeNull();
      const expected = [["SWRLRule", [], [], []]];
      if (recovered) expected.push(chain("z", "hi"));
      if (after.length)
        expected.push(
          ax(
            "SubPropertyChainOf",
            [op("q"), op("p")],
            ["OWLObjectInverseOf", op("r")],
          ),
        );
      expect(row.axioms).toEqual(expected);
      expect(row.unparsed).toHaveLength(recovered ? 0 : 5);
    },
  );

for (const observe of [observeDirect, observeManager])
  test.each([
    ["repeated", ["a"], ["a", "b"]],
    ["no-repeat", ["a"], ["b"]],
    ["all-redirected", [], ["a", "b"]],
  ])(
    observe.name +
      " preserves XML chain ownership after legacy annotation drain (%s)",
    async (id, before, after) => {
      const text = redirectedChainXml(before, after, "copy", true);
      const row = await observe(
        traversalInventory([{ id, format: "rdfxml", text }]).find(
          ({ request, mode, transport }) =>
            request.format === "rdfxml" &&
            mode === "compatible" &&
            transport === "string",
        ),
      );
      expect(row.failure).toBeNull();
      const property = entity("AnnotationProperty", owl + "propertyChainAxiom");
      const negative = ax(
        "NegativeDataPropertyAssertion",
        dp("d"),
        individual("i"),
        ["OWLLiteral", "v", "", string],
      );
      if (before.length)
        negative
          .at(-1)
          .push([
            "OWLAnnotation",
            property,
            ["OWLAnonymousIndividual", expect.any(String), "a"],
            [],
          ]);
      const expected = [negative, ["SWRLRule", [], [], []]];
      if (before.length) expected.push(chain("z", "hi"));
      expected.push(
        ax(
          "SubPropertyChainOf",
          [op("q"), op("p")],
          [
            "OWLObjectInverseOf",
            [
              "OWLObjectProperty",
              ["IRI", expect.stringMatching(/^_:genid\d+$/)],
            ],
          ],
        ),
        ax(
          "SubAnnotationPropertyOf",
          property,
          entity("AnnotationProperty", rdfs + "label"),
        ),
      );
      expect(row.axioms).toEqual(expected);
      expect(row.unparsed).toHaveLength(before.length ? 0 : 5);
    },
  );

const headCounts = traversalInventory(
  [1, 2, 3].flatMap((count) => [
    {
      id: "heads-" + count,
      format: "turtle",
      text:
        prefixes +
        ":z owl:propertyChainAxiom " +
        Array(count).fill("(:q :p)").join(", ") +
        " . " +
        hiCopy,
    },
    { id: "heads-" + count, format: "rdfxml", text: chainXml(count) },
  ]),
).filter(
  ({ request, mode }) => request.format !== "auto" && mode !== "default",
);

for (const observe of [observeDirect, observeManager])
  test.each(headCounts)(
    observe.name +
      " $request.format $request.id $transport $mode recovers one copied chain",
    async (entry) => {
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual([chain("z", "hi")]);
      expect(row.unparsed).toEqual([]);
    },
  );

const draftPrefixes =
  prefixes +
  `@prefix owl2: <${markerNamespaces.owl2}> . @prefix owl11: <${markerNamespaces.owl11}> . `;

// Annotation-property domains use callback IRIs without acquiring the list.
// Matching itself must reject competing physical links hidden by folding.
for (const observe of [observeDirect, observeManager])
  test.each([
    [
      "two rests",
      "a rdf:List; rdf:first :B; rdf:rest rdf:nil, owl2:nil",
      false,
    ],
    [
      "two firsts",
      "a rdf:List; rdf:first :B; owl2:first :B; rdf:rest rdf:nil",
      false,
    ],
    [
      "exact repeats",
      "a rdf:List; rdf:first :B, :B; rdf:rest rdf:nil, rdf:nil",
      true,
    ],
    [
      "aliases",
      "owl11:type owl2:List; owl2:first :B; owl11:rest owl2:nil",
      true,
    ],
    ["unmarked", "rdf:first :B; rdf:rest rdf:nil, owl2:nil", true],
  ])(
    observe.name + " matches domain list cells with %s",
    async (id, fields, matches) => {
      const marked = `[rdf:first :A; rdf:rest [${fields}]]`;
      const plain = "(:A :B)";
      for (const [base, copy] of [
        [plain, marked],
        [marked, plain],
      ]) {
        const text =
          draftPrefixes +
          `
        :p a owl:AnnotationProperty; rdfs:domain _:base .
        _:base a owl:Class; owl:intersectionOf ${base} .
        [] a owl:Axiom; owl:annotatedSource :p; owl:annotatedProperty rdfs:domain;
           owl:annotatedTarget [a owl:Class; owl:intersectionOf ${copy}]; rdfs:label "test" .`;
        const row = await observe(
          explicitEntries([{ id, format: "turtle", text }])[0],
        );
        expect(row.failure).toBeNull();
        const domains = row.axioms.filter(
          ([kind]) => kind === "OWLAnnotationPropertyDomainAxiom",
        );
        expect(domains.map((domain) => domain[3])).toEqual(
          matches ? [[label("test")], []] : [[]],
        );
        expect(
          row.unparsed.some(
            ({ predicate }) => predicate.value === owl + "annotatedTarget",
          ),
        ).toBe(!matches);
      }
    },
  );

const physicalChain = (end, extra = "") =>
  `[rdf:first :q; rdf:rest [rdf:first :p; rdf:rest ${end} ${extra}]]`;
const validChain = "(:q :p)";
const legacyChain = physicalChain("owl2:nil");
const equalHeads = [validChain, validChain];
const draftBottom = markerNamespaces.owl2 + "bottomObjectProperty";
const bottom = owl + "bottomObjectProperty";
for (const observe of [observeDirect, observeManager]) {
  test.each([
    ["duplicate", equalHeads, validChain, [chain(draftBottom)]],
    ["canonical", equalHeads, validChain, [chain(bottom, "hi")]],
    [
      "unique",
      [validChain],
      validChain,
      [chain(bottom, "hi"), chain(draftBottom)],
    ],
    [
      "exact",
      ["_:live", validChain],
      "_:live",
      [chain(bottom, "hi"), chain(draftBottom)],
    ],
  ])(
    observe.name + " checks converted chain owner for %s target",
    async (id, heads, target, expected) => {
      const source =
        id === "canonical"
          ? "owl:bottomObjectProperty"
          : "owl2:bottomObjectProperty";
      const text =
        draftPrefixes +
        (target === "_:live" ? "_:live rdf:first :q; rdf:rest (:p) . " : "") +
        `${source} owl:propertyChainAxiom ${heads.join(", ")} . ` +
        chainCopy('rdfs:label "hi"', target, "[]", source);
      const row = await observe(
        explicitEntries([{ id, format: "turtle", text }])[0],
      );
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual(expected);
      if (id === "duplicate") {
        expect(
          row.unparsed.map(({ predicate }) => predicate.value).sort(),
        ).toEqual(
          [
            rdf + "type",
            owl + "annotatedSource",
            owl + "annotatedProperty",
            owl + "annotatedTarget",
            rdfs + "label",
          ].sort(),
        );
        expect(row.unparsed).toContainEqual(
          expect.objectContaining({
            predicate: named(rdfs + "label"),
            object: rdfLiteral("hi"),
          }),
        );
      } else expect(row.unparsed).toEqual([]);
    },
  );
  test.each([
    ["legacy copy", equalHeads, legacyChain, false],
    [
      "legacy assertions",
      [legacyChain, physicalChain("owl11:nil")],
      validChain,
      false,
    ],
    ["valid first", [validChain, legacyChain], validChain, true],
    ["valid last", [legacyChain, validChain], validChain, true],
    ["single assertion", [legacyChain], validChain, true],
    ["single copy", [validChain], legacyChain, true],
    [
      "identical links",
      equalHeads,
      physicalChain("rdf:nil, rdf:nil", "; rdf:first :p"),
      true,
    ],
    ["conflicting rest", equalHeads, physicalChain("rdf:nil, owl2:nil"), false],
    [
      "conflicting rest reversed",
      equalHeads,
      physicalChain("owl2:nil, rdf:nil"),
      false,
    ],
    [
      "conflicting first predicates",
      equalHeads,
      physicalChain("rdf:nil", "; owl2:first :p"),
      false,
    ],
    [
      "conflicting rest predicates",
      equalHeads,
      physicalChain("rdf:nil", "; owl11:rest rdf:nil"),
      false,
    ],
    ["alias predicates", equalHeads, "[owl2:first :q; owl11:rest (:p)]", true],
    [
      "exact legacy",
      ["_:live", validChain],
      "_:live",
      true,
      "_:live rdf:first :q; rdf:rest [rdf:first :p; rdf:rest owl11:nil] . ",
    ],
    [
      "cached legacy tail",
      equalHeads,
      "[rdf:first :q; rdf:rest _:tail]",
      false,
      "_:tail rdf:first :p; rdf:rest owl11:nil . " +
        chainCopy('rdfs:label "other"', "[rdf:first :other; rdf:rest _:tail]"),
    ],
  ])(
    observe.name + " checks physical chain eligibility for %s",
    async (id, heads, target, recovered, before = "") => {
      const text =
        draftPrefixes +
        before +
        `:z owl:propertyChainAxiom ${heads.join(", ")} . ` +
        chainCopy('rdfs:label "hi"', target);
      const row = await observe(
        explicitEntries([{ id, format: "turtle", text }])[0],
      );
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual([recovered ? chain("z", "hi") : chain("z")]);
      if (!recovered)
        expect(row.unparsed).toContainEqual(
          expect.objectContaining({
            predicate: named(rdfs + "label"),
            object: rdfLiteral("hi"),
          }),
        );
    },
  );
  test.each([
    [
      "assertion",
      physicalChain("rdf:nil, owl2:nil") + ", " + validChain,
      validChain,
    ],
    ["single copy", validChain, physicalChain("rdf:nil, owl2:nil")],
  ])(
    observe.name + " reports physical chain acquisition errors on %s",
    async (id, heads, target) => {
      const text =
        draftPrefixes +
        `:z owl:propertyChainAxiom ${heads} . ` +
        chainCopy('rdfs:label "hi"', target);
      const entry = explicitEntries([{ id, format: "turtle", text }])[0];
      await expect(
        capped(entry, observe === observeManager, 2),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate: rdf + "rest",
        observed: 2,
      });
    },
  );
}

const chainVariants = [
  ["same", repeatedHeads + hiCopy + hiCopy, [chain("z", "hi")]],
  ["empty", repeatedHeads + chainCopy(""), [chain("z")]],
  ["late-bare", hiCopy + hiCopy + repeatedHeads, [chain("z", "hi")]],
  [
    "distinct",
    repeatedHeads + hiCopy + chainCopy('rdfs:label "bye"') + hiCopy,
    [chain("z", "hi"), chain("z", "bye")],
  ],
  [
    "distinct-reversed",
    chainCopy('rdfs:label "bye"') + hiCopy + repeatedHeads,
    [chain("z", "hi"), chain("z", "bye")],
  ],
  [
    "typed",
    repeatedHeads +
      chainCopy("rdfs:label true") +
      chainCopy('rdfs:label "true"'),
    [
      chain("z", "true"),
      [
        "OWLSubPropertyChainOfAxiom",
        [op("q"), op("p")],
        op("z"),
        [
          [
            "OWLAnnotation",
            entity("AnnotationProperty", rdfs + "label"),
            [
              "OWLLiteral",
              "true",
              "",
              entity("Datatype", "http://www.w3.org/2001/XMLSchema#boolean"),
            ],
            [],
          ],
        ],
      ],
    ],
  ],
  [
    "properties",
    repeatedHeads + hiCopy + chainCopy('rdfs:comment "hi"'),
    [
      chain("z", "hi"),
      [
        "OWLSubPropertyChainOfAxiom",
        [op("q"), op("p")],
        op("z"),
        [
          [
            "OWLAnnotation",
            entity("AnnotationProperty", rdfs + "comment"),
            ["OWLLiteral", "hi", "", string],
            [],
          ],
        ],
      ],
    ],
  ],
  [
    "independent",
    repeatedHeads + ":z owl:propertyChainAxiom (:p :q) . " + hiCopy,
    [chain("z", "hi"), ax("SubPropertyChainOf", [op("p"), op("q")], op("z"))],
  ],
  [
    "live",
    ":z owl:propertyChainAxiom _:live, (:q :p) . _:live rdf:first :q; rdf:rest (:p) . " +
      chainCopy('rdfs:label "hi"', "_:live"),
    [chain("z", "hi")],
  ],
  [
    "repeated",
    ":z owl:propertyChainAxiom (:q :q :p), (:q :q :p) . " +
      chainCopy('rdfs:label "hi"', "(:q :q :p)"),
    [
      [
        "OWLSubPropertyChainOfAxiom",
        [op("q"), op("q"), op("p")],
        op("z"),
        [label("hi")],
      ],
    ],
  ],
];
for (const managed of [true, false]) {
  const route = managed ? "manager" : "direct";
  for (const [id, body, expected] of chainVariants)
    test.each(
      explicitEntries([{ id, format: "turtle", text: prefixes + body }]),
    )(
      route +
        " settles copied chain $request.id $transport $mode at its exact quota",
      async (entry) => {
        const cap = expected.length;
        const { ontology, unparsed } = await cappedRead(entry, managed, cap);
        const actual = [...ontology.getAxioms()].map((a) =>
          a.toStructuralTuple(),
        );
        expect(actual).toHaveLength(cap);
        expect(actual).toEqual(expect.arrayContaining(expected));
        expect(unparsed).toEqual([]);
        await expect(capped(entry, managed, cap - 1)).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAxioms",
          limit: cap - 1,
        });
      },
    );
  test.each(["return", "throw", "abort"])(
    route + " calls the supplied chain factory in order (%s)",
    async (action) => {
      const entry = explicitEntries([
        {
          id: "supplier",
          format: "turtle",
          text: prefixes + repeatedHeads + hiCopy,
        },
      ])[0];
      const controller = new AbortController();
      const reason = new Error("second chain");
      const calls = [];
      const factory = new (class extends OWLDataFactory {
        getOWLSubPropertyChainOfAxiom(members, owner, annotations) {
          expect(this).toBe(factory);
          calls.push([
            members.map((p) => p.iri.value),
            owner.iri.value,
            [...annotations].map((a) => a.value.lexicalForm),
          ]);
          if (calls.length === 2) {
            if (action === "throw") throw reason;
            if (action === "abort") controller.abort(reason);
            return super.getOWLSubPropertyChainOfAxiom(
              members,
              members[0],
              annotations,
            );
          }
          return super.getOWLSubPropertyChainOfAxiom(
            members,
            owner,
            annotations,
          );
        }
      })(java);
      const load = cappedRead(
        entry,
        managed,
        3,
        { signal: controller.signal },
        false,
        factory,
      );
      const bare = [["urn:roles:q", "urn:roles:p"], "urn:roles:z", []];
      const annotated = [bare[0], bare[1], ["hi"]];
      if (action === "return") {
        const { ontology } = await load;
        expect(calls).toEqual([annotated, bare, bare]);
        const actual = [...ontology.getAxioms()].map((a) =>
          a.toStructuralTuple(),
        );
        expect(actual).toHaveLength(2);
        expect(actual).toEqual(
          expect.arrayContaining([chain("z", "hi"), chain("q")]),
        );
      } else {
        await expect(load).rejects.toBe(reason);
        expect(calls).toEqual([annotated, bare]);
      }
    },
  );
}

const unrelatedCopy = explicitEntries([
  {
    id: "chain-equal-count-unrelated",
    format: "turtle",
    text:
      prefixes +
      ":S owl:propertyChainAxiom (:A :B), (:A :B) . " +
      chainCopy('rdfs:label "x"', "(:A :B)", "_:good", ":S") +
      chainCopy('rdfs:label "other"', "_:ad", "_:bad", ":S") +
      "_:ad rdf:first :A; rdf:rest (:D) . ",
  },
]);
for (const observe of [observeManager, observeDirect])
  test.each(unrelatedCopy)(
    observe.name + " $request.id $transport $mode preserves only A/D metadata",
    async (entry) => {
      const row = await observe(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual([
        [
          "OWLSubPropertyChainOfAxiom",
          [op("A"), op("B")],
          op("S"),
          [label("x")],
        ],
      ]);
      const subject = {
        termType: "BlankNode",
        value: expect.stringMatching(/_a_bad$/u),
      };
      const target = {
        termType: "BlankNode",
        value: expect.stringMatching(/_a_ad$/u),
      };
      expect(row.unparsed).toHaveLength(5);
      expect(row.unparsed).toEqual(
        expect.arrayContaining(
          [
            [rdf + "type", named(owl + "Axiom")],
            [owl + "annotatedSource", named("urn:roles:S")],
            [owl + "annotatedProperty", named(owl + "propertyChainAxiom")],
            [owl + "annotatedTarget", target],
            [rdfs + "label", rdfLiteral("other")],
          ].map(([predicate, object]) => ({
            subject,
            predicate: named(predicate),
            object,
          })),
        ),
      );
    },
  );

for (const managed of [true, false]) {
  const route = managed ? "manager" : "direct";
  test(
    route +
      " preserves the physical shared-tail failure across equal chain heads",
    async () => {
      const entry = explicitEntries([
        {
          id: "shared-tail",
          format: "turtle",
          text:
            prefixes +
            "_:tail rdf:first :p; rdf:rest rdf:nil . :z owl:propertyChainAxiom [rdf:first :q; rdf:rest _:tail], [rdf:first :q; rdf:rest _:tail] . " +
            hiCopy,
        },
      ])[0];
      await expect(capped(entry, managed, 2)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        message: "Shared or crossed RDF list tails are not allowed",
      });
    },
  );
  test.each([
    ["inverse", "([owl:inverseOf :q] :p)", ":z"],
    ["missing-tail", "[rdf:first :q; rdf:rest [rdf:first :p]]", ":z"],
    ["owner", "(:q :p)", ":other"],
    ["repeat", "(:q :q :p)", ":z"],
  ])(
    route + " leaves an unproved %s chain copy unmatched",
    async (id, target, source) => {
      const entry = explicitEntries([
        {
          id,
          format: "turtle",
          text:
            prefixes +
            repeatedHeads +
            chainCopy('rdfs:label "hi"', target, "_:bad", source),
        },
      ])[0];
      const row = await (managed ? observeManager : observeDirect)(entry);
      expect(row.failure).toBeNull();
      expect(row.axioms).toEqual(
        id === "inverse"
          ? [
              chain("z"),
              ax("InverseObjectProperties", [
                ["OWLObjectInverseOf", op("q")],
                op("q"),
              ]),
            ]
          : [chain("z")],
      );
      expect(row.unparsed).toContainEqual({
        subject: {
          termType: "BlankNode",
          value: expect.stringMatching(/_a_bad$/u),
        },
        predicate: named(rdfs + "label"),
        object: rdfLiteral("hi"),
      });
    },
  );
}

test.each(["Object", "Datatype"])(
  "a detached chain revalidates borrowed %sProperty members in list order",
  async (kind) => {
    // The named owners schedule disjoint translation before the copied chain.
    const entry = explicitEntries([
      {
        id: "borrowed",
        format: "turtle",
        text:
          prefixes +
          "_:h rdf:first :p; rdf:rest (:first) . :first a owl:ObjectProperty . " +
          `:p a owl:${kind}Property . :first22090 a owl:AllDisjointProperties; owl:members _:h . :C owl:propertyChainAxiom (:p :first), (:p :first) . ` +
          chainCopy('rdfs:label "hi"', "_:h", ":late0", ":C"),
      },
    ])[0];
    const calls = [];
    class Factory extends OWLDataFactory {
      getOWLDisjointDataPropertiesAxiom(...args) {
        calls.push("data");
        return super.getOWLDisjointDataPropertiesAxiom(...args);
      }
      getOWLDisjointObjectPropertiesAxiom(...args) {
        calls.push("disjoint");
        return super.getOWLDisjointObjectPropertiesAxiom(...args);
      }
      getOWLSubPropertyChainOfAxiom(...args) {
        if (args[2].length) calls.push(args[0].map((p) => p.iri.value));
        return super.getOWLSubPropertyChainOfAxiom(...args);
      }
    }
    const load = cappedRead(entry, false, 4, {}, false, new Factory(java));
    if (kind === "Datatype") {
      await expect(load).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        message: "Invalid shared RDF list for an object property chain",
      });
      expect(calls).toEqual(["data"]);
      return;
    }
    const { ontology, unparsed } = await load;
    expect(calls).toEqual(["disjoint", ["urn:roles:p", "urn:roles:first"]]);
    expect(
      [...ontology.getAxiomsByType("OWLSubPropertyChainOfAxiom")].map((a) =>
        a.toStructuralTuple(),
      ),
    ).toEqual([
      [
        "OWLSubPropertyChainOfAxiom",
        [op("p"), op("first")],
        op("C"),
        [label("hi")],
      ],
    ]);
    expect(unparsed).toEqual([]);
  },
);
