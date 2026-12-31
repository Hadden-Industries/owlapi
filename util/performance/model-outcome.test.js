/** Synthetic public tuples let us vary only one model fact per observation. */
import assert from "node:assert/strict";
import { IRI, OWLManager, StringDocumentSource } from "../../index.js";
import { referenceIndex, searchBudget } from "./structural-outcome.mjs";
import { modelOutcome } from "./model-outcome.mjs";

function outcome({
  scope = "request1",
  label = "a",
  split = false,
  reverse = false,
  merge = false,
  drop = false,
  version = "urn:v1",
  declaration = "urn:import",
  leftover,
} = {}) {
  const blank = (id, documentScope = scope) => [
    "OWLAnonymousIndividual",
    documentScope,
    id,
  ];
  const entry = (tuple) => ({ toStructuralTuple: () => tuple });
  const property = ["OWLAnnotationProperty", ["IRI", "urn:p"]];
  const annotation = (id, documentScope) =>
    entry(["OWLAnnotation", property, blank(id, documentScope), []]);
  const assertion = (name, id) =>
    entry([
      "OWLClassAssertionAxiom",
      ["OWLClass", ["IRI", name]],
      blank(id),
      [],
    ]);
  const axioms = [assertion("urn:C", label), assertion("urn:D", "b")];
  const annotations = [annotation(split ? "b" : label), annotation("c")];
  const root = {
    getOntologyID: () => ({ ontologyIRI: { value: "urn:root" } }),
    getImportsDeclarations: () => new Set([{ iri: { value: declaration } }]),
    getAxioms: () => new Set(reverse ? axioms.reverse() : axioms),
    getAxiomCount: () => axioms.length,
    getAnnotations: () =>
      new Set(reverse ? annotations.reverse() : annotations),
  };
  const imported = {
    getOntologyID: () => ({
      ontologyIRI: { value: "urn:import" },
      versionIRI: { value: version },
    }),
    getImportsDeclarations: () => new Set(),
    getAxioms: () => new Set(),
    getAxiomCount: () => 0,
    getAnnotations: () =>
      new Set(
        drop ? [] : [annotation(label, merge ? scope : scope + "-import")],
      ),
  };
  return modelOutcome(
    root,
    new Set(reverse ? [imported, root] : [root, imported]),
    {
      getOntologyFormat: (member) =>
        member !== root || !leftover
          ? undefined
          : {
              getOntologyLoaderMetaData: () => ({
                getHeaderState: () => "PARSED_ONE_HEADER",
                getTripleCount: () => 1,
                getGuessedDeclarations: () => [],
                getUnparsedTriples: () => [leftover],
              }),
            },
    },
  );
}

test("the same source label in two documents must not collapse to one individual", () => {
  const expected = outcome({ label: "same-source-individual" });
  assert.equal(
    outcome({ scope: "fresh", label: "different", reverse: true }),
    expected,
  );
  assert.notEqual(
    outcome({ label: "same-source-individual", merge: true }),
    expected,
  );
});

test("RDF leftovers belong to each document, with document-local blank labels", async () => {
  const source = (iri, body) =>
    new StringDocumentSource(
      `@prefix owl: <http://www.w3.org/2002/07/owl#> .
     <${iri}> a owl:Ontology . ${body}`,
      { format: "turtle", documentIRI: iri },
    );
  const rootData = '_:same <urn:p> "root"@en . _:same <urn:q> "other" .';
  const childData = '_:same <urn:p> "child"@en .';
  async function load(rootBody = rootData, childBody = childData) {
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: { load: async (iri) => source(iri, childBody) },
    });
    const root = await manager.loadOntologyFromOntologyDocument(
      source("urn:root", "<urn:root> owl:imports <urn:child> . " + rootBody),
      { parsingMode: "compatible" },
    );
    const closure = manager.getImportsClosure(root);
    assert.equal(closure.size, 2);
    for (const member of closure) {
      assert.equal(member.getAxiomCount(), 0);
      const metadata = manager
        .getOntologyFormat(member)
        .getOntologyLoaderMetaData();
      assert.equal(
        metadata.getUnparsedTriples().length,
        member === root ? 2 : Number(Boolean(childBody)),
      );
    }
    return modelOutcome(root, closure, manager);
  }
  const expected = await load();
  assert.equal(
    await load('_:b <urn:q> "other" . _:b <urn:p> "root"@en .'),
    expected,
  );
  assert.notEqual(await load(undefined, ""), expected);
  assert.notEqual(await load(rootData.replace("@en", "@fr")), expected);
  assert.notEqual(await load(rootData.replace("_:same", "_:split")), expected);
});

test("anonymous references survive scope, label and public set order changes", () => {
  const original = outcome();
  assert.match(original, /^[0-9a-f]{64}$/u);
  assert.equal(
    outcome({ scope: "request2", label: "z", reverse: true }),
    original,
  );
  assert.notEqual(outcome({ split: true }), original);
});

test("import annotations, version and declarations all contribute to the outcome", () => {
  const original = outcome();
  assert.notEqual(outcome({ drop: true }), original);
  assert.notEqual(outcome({ version: "urn:v2" }), original);
  assert.notEqual(outcome({ declaration: "urn:other" }), original);
});

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "preserve graph evidence follows the %s public profile",
  async (behaviorProfileId) => {
    const manager = OWLManager.createOWLOntologyManager({ behaviorProfileId });
    const graph = await manager.loadOntologyGraphFromOntologyDocument(
      new StringDocumentSource(
        "Prefix(:=<urn:test:>) Ontology(SubClassOf(:B ObjectIntersectionOf(:A :A)))",
        { format: "functional", documentIRI: "urn:test" },
      ),
      { parsingMode: "preserve", behaviorProfileId },
    );
    const {
      ontology,
      documents: [{ context }],
    } = graph;
    const closure = manager.getImportsClosure(ontology);
    const observe = (sourceStructure) =>
      modelOutcome(
        ontology,
        closure,
        manager,
        new Map([[ontology, { ...context, sourceStructure }]]),
        { behaviorProfileId, parsingMode: "preserve" },
      );
    const source = context.sourceStructure;
    const original = observe(source);
    if (behaviorProfileId === "normative-v1") {
      const [arity] = source.arityWitnesses;
      for (const change of [
        { roles: [] },
        { arityWitnesses: [{ ...arity, originalCount: 3 }] },
      ])
        assert.notEqual(observe({ ...source, ...change }), original);
      for (const change of [
        { policy: "compatible" },
        { version: 2 },
        { statements: undefined },
        { expressions: undefined },
      ])
        assert.throws(() => observe({ ...source, ...change }));
    }
  },
);

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "RDF preserve retains structured statements for %s",
  async (behaviorProfileId) => {
    const request = { behaviorProfileId, parsingMode: "preserve" };
    const open = () =>
      new StringDocumentSource(
        "@prefix owl: <http://www.w3.org/2002/07/owl#> . @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> . <urn:r> a owl:Ontology . <urn:C> a rdfs:Class ; rdfs:subClassOf <urn:D> .",
        { format: "turtle", documentIRI: "urn:r" },
      );
    const first = OWLManager.createOWLOntologyManager({ behaviorProfileId });
    const root = await first.loadOntologyFromOntologyDocument(open(), request);
    const original = modelOutcome(root, first.getImportsClosure(root), first);
    const manager = OWLManager.createOWLOntologyManager({ behaviorProfileId });
    const {
      ontology,
      documents: [{ context }],
    } = await manager.loadOntologyGraphFromOntologyDocument(open(), request);
    const closure = manager.getImportsClosure(ontology);
    assert.equal(modelOutcome(ontology, closure, manager), original);
    const observe = (sourceStructure) =>
      modelOutcome(
        ontology,
        closure,
        manager,
        new Map([[ontology, { ...context, sourceStructure }]]),
        request,
      );
    const source = context.sourceStructure;
    assert.equal(source.statements.length, 2);
    assert.notEqual(observe(source), observe({ ...source, statements: [] }));
    assert.notEqual(
      observe(source),
      observe({ ...source, expressions: [source.statements[0].object] }),
    );
  },
);

test("RDF header, triple count and guessed declarations contribute independently", () => {
  const root = {
    getOntologyID: () => ({}),
    getAxioms: () => [],
    getAxiomCount: () => 0,
    getAnnotations: () => [],
    getImportsDeclarations: () => [],
  };
  const observe = (change = {}) =>
    modelOutcome(root, new Set([root]), {
      getOntologyFormat: () => ({
        getOntologyLoaderMetaData: () => ({
          getUnparsedTriples: () => [],
          getHeaderState: () => "PARSED_ONE_HEADER",
          getTripleCount: () => 1,
          getGuessedDeclarations: () => [],
          ...change,
        }),
      }),
    });
  for (const change of [
    { getHeaderState: () => "PARSED_ZERO_HEADERS" },
    { getTripleCount: () => 2 },
    {
      getGuessedDeclarations: () => [
        { iri: { value: "urn:guessed" }, entityType: "OWLClass" },
      ],
    },
  ])
    assert.notEqual(observe(change), observe());
});

function observeFacts(axioms, diagnostics = [], triples = [], sourceStructure) {
  const root = {
    getOntologyID: () => ({}),
    getAxioms: () => axioms,
    getAxiomCount: () => axioms.length,
    getAnnotations: () => [],
    getImportsDeclarations: () => [],
  };
  return modelOutcome(
    root,
    [root],
    {
      getOntologyFormat: () => ({
        getOntologyLoaderMetaData: () => ({
          getUnparsedTriples: () => triples,
          getHeaderState: () => "PARSED_ONE_HEADER",
          getTripleCount: () => triples.length,
          getGuessedDeclarations: () => [],
        }),
      }),
    },
    new Map([
      [
        root,
        { documentIRI: IRI.create("urn:root"), diagnostics, sourceStructure },
      ],
    ]),
  );
}

const factory = OWLManager.createOWLOntologyManager().getOWLDataFactory();
const anonymous = (id) => factory.getOWLAnonymousIndividual(id);

const profiles = ["normative-v1", "java-owlapi-5.5.1"];
async function parseFacts(behaviorProfileId, body, format = "turtle") {
  const manager = OWLManager.createOWLOntologyManager({ behaviorProfileId });
  const text =
    format === "turtle"
      ? `@prefix owl: <http://www.w3.org/2002/07/owl#> .
  @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
  @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> . ${body}`
      : `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:owl="http://www.w3.org/2002/07/owl#">${body}</rdf:RDF>`;
  const {
    ontology,
    documents: [{ context }],
  } = await manager.loadOntologyGraphFromOntologyDocument(
    new StringDocumentSource(text, { format, documentIRI: "urn:doc" }),
    { behaviorProfileId, parsingMode: "compatible", collectWarnings: true },
  );
  const observe = (diagnostics = context.diagnostics) =>
    modelOutcome(
      ontology,
      manager.getImportsClosure(ontology),
      manager,
      new Map([[ontology, { ...context, diagnostics }]]),
    );
  return { observe, diagnostics: context.diagnostics };
}

test.each(profiles)(
  "mixed headers survive fresh %s parser blank labels",
  async (profile) => {
    const load = () =>
      parseFacts(profile, "<urn:other> a owl:Ontology . _:a a owl:Ontology .");
    const { observe, diagnostics } = await load();
    assert.ok(
      diagnostics.some((d) => d.code === "RDF_MULTIPLE_ONTOLOGY_HEADERS"),
    );
    assert.equal(observe(), (await load()).observe());
  },
);

test("header resources include numeric blank labels and arbitrary absolute schemes", () => {
  const observe = (id, iri = "x+scheme.foo:abc", selected = id) =>
    observeFacts(
      [],
      [
        {
          code: "RDF_MULTIPLE_ONTOLOGY_HEADERS",
          selectedOntologyIRI: selected,
          candidateOntologyIRIs: [iri, id],
        },
      ],
    );
  assert.equal(observe("01"), observe("02"));
  assert.notEqual(observe("01"), observe("01", "x+scheme.foo:def"));
  assert.notEqual(observe("01"), observe("01", undefined, "02"));
});

test.each([
  [
    profiles[0],
    "RDFXML_STRAY_ATTRIBUTE_SKIPPED",
    '<owl:Ontology rdf:about="urn:doc" tyypo="x"/>',
    ["attribute"],
    "rdfxml",
  ],
  [
    profiles[1],
    "RDF_LIST_NON_NIL_TERMINATOR",
    "<urn:z> owl:propertyChainAxiom [rdf:first <urn:q>; rdf:rest [rdf:first <urn:p>; rdf:rest <urn:end>]] .",
    ["terminator"],
    "turtle",
  ],
  ...profiles.map((profile) => [
    profile,
    "RDF_OWL_FULL_DATA_PROPERTY_RANGE_AS_CLASS",
    "<urn:p> a owl:DatatypeProperty ; rdfs:range <urn:C> . <urn:C> a owl:Class .",
    ["property", "range"],
    "turtle",
  ]),
  [
    profiles[1],
    "RDF_UNDECLARED_ANNOTATION_PROPERTY",
    '_:a a <urn:A> . _:a <urn:p> "x" .',
    ["subject"],
    "turtle",
  ],
])(
  "%s retains %s recovery fields privately",
  async (profile, code, body, keys, format) => {
    const { observe, diagnostics } = await parseFacts(profile, body, format);
    const original = diagnostics.find((d) => d.code === code);
    assert.ok(original);
    const change = (fields) =>
      observe(
        diagnostics.map((d) => (d === original ? { ...d, ...fields } : d)),
      );
    assert.equal(change({ message: "private", path: "private" }), observe());
    for (const key of keys) {
      assert.equal(typeof original[key], "string");
      assert.notEqual(change({ [key]: "urn:changed" }), observe(), key);
    }
  },
);

test("partial resource warnings share blank identities while literal objects remain lexical", () => {
  const observe = (id, subject = id, predicate = "urn:p", object = "01") =>
    observeFacts(
      [],
      [
        { code: "RDF_DETACHED_SUBCLASS_ANNOTATION", subject: id },
        {
          code: "RDF_REPEATED_CLASS_EXPRESSION_ANNOTATION",
          subject,
          predicate,
        },
        {
          code: "RDF_OWL_FULL_OBJECT_PROPERTY_LITERAL",
          subject: id,
          predicate: "urn:q",
          object,
        },
      ],
    );
  assert.equal(observe("01"), observe("02"));
  assert.notEqual(observe("01"), observe("01", "02"));
  assert.notEqual(observe("01"), observe("01", "01", "urn:z"));
  assert.notEqual(observe("01"), observe("01", "01", "urn:p", "02"));
});

test("a parsed leftover follows the anchored OWL individual", async () => {
  const observe = async (a, b, target) =>
    (
      await parseFacts(
        profiles[0],
        `<urn:A> a owl:Class . <urn:B> a owl:Class . _:${a} a <urn:A> . _:${b} a <urn:B> . _:${target} <urn:p> "x" .`,
      )
    ).observe();
  assert.equal(await observe("a", "b", "a"), await observe("z", "y", "z"));
  assert.notEqual(await observe("a", "b", "a"), await observe("a", "b", "b"));
});

test("only unambiguous local OWL labels anchor RDF references", () => {
  const triple = (value) => ({
    subject: { termType: "BlankNode", value },
    predicate: { termType: "NamedNode", value: "urn:p" },
    object: { termType: "Literal", value: "x" },
  });
  const original = outcome({ leftover: triple("a") });
  assert.equal(
    original,
    outcome({
      label: "z",
      scope: "fresh",
      reverse: true,
      leftover: triple("z"),
    }),
  );
  assert.notEqual(original, outcome({ leftover: triple("b") }));
  const assertion = (scope, iri) => ({
    toStructuralTuple: () => [
      "OWLClassAssertionAxiom",
      ["OWLClass", ["IRI", iri]],
      ["OWLAnonymousIndividual", scope, "a"],
      [],
    ],
  });
  const axioms = [assertion("first", "urn:C"), assertion("second", "urn:D")];
  assert.equal(
    observeFacts(axioms, [], [triple("a")]),
    observeFacts(axioms.reverse(), [], [triple("a")]),
  );
  const symmetric = ["a", "b"].map((id) =>
    factory.getOWLClassAssertionAxiom(
      factory.getOWLClass(IRI.create("urn:C")),
      anonymous(id),
    ),
  );
  assert.equal(
    observeFacts(symmetric, [], [triple("a")]),
    observeFacts(symmetric.reverse(), [], [triple("b")]),
  );
});
const property = (id) => factory.getOWLObjectProperty(IRI.create("urn:" + id));

test("an anchored oneOf tolerates factory reordering, a chain retains direction", () => {
  const observe = (a, b, chain) =>
    observeFacts([
      factory.getOWLClassAssertionAxiom(
        factory.getOWLClass(IRI.create("urn:C")),
        anonymous(a),
      ),
      factory.getOWLSubClassOfAxiom(
        factory.getOWLClass(IRI.create("urn:D")),
        factory.getOWLObjectOneOf([anonymous(a), anonymous(b)]),
      ),
      factory.getOWLSubPropertyChainOfAxiom(chain.map(property), property("r")),
    ]);
  const expected = observe("a", "b", ["p", "q"]);
  assert.equal(observe("z", "b", ["p", "q"]), expected);
  assert.notEqual(observe("a", "b", ["q", "p"]), expected);
});

test("bijections preserve directed cycles, component multiplicity and symmetry", () => {
  const cycle = (ids) =>
    ids.map((id, i) =>
      factory.getOWLObjectPropertyAssertionAxiom(
        property("p"),
        anonymous(id),
        anonymous(ids[(i + 1) % ids.length]),
      ),
    );
  const observe = (...cycles) => observeFacts(cycles.flatMap(cycle));
  const abc = ["a", "b", "c"],
    def = ["d", "e", "f"];
  for (const ids of [
    ["a", "c", "b"],
    ["x", "y", "z"],
    ["i", "k", "j"],
  ])
    assert.equal(observe(ids), observe(abc));
  assert.equal(observe(abc, def), observe(def, abc));
  assert.notEqual(observe(abc, def), observe([...abc, ...def]));
  const set = (prefix) =>
    observeFacts([
      factory.getOWLSameIndividualAxiom(
        Array.from({ length: 14 }, (_, i) => anonymous(prefix + i)),
      ),
    ]);
  assert.equal(set("a"), set("z"));
});

test("typed warnings refer to the same blanks as document metadata", () => {
  const named = (value) => ({ termType: "NamedNode", value });
  const observe = (prefix, target = 0, other = target) => {
    const triple = (i, id) => ({
      subject: { termType: "BlankNode", value: prefix + i },
      predicate: named("urn:p"),
      object: named("urn:" + id),
    });
    const warning = (i) => ({
      code: "RDF_WARNING",
      quad: {
        graph: { termType: "DefaultGraph", value: "" },
        ...triple(i, "o"),
      },
    });
    return observeFacts(
      [],
      [warning(target), warning(other)],
      [triple(0, "a"), triple(1, "b")],
    );
  };
  assert.equal(observe("first"), observe("second"));
  assert.notEqual(observe("first"), observe("first", 1));
  assert.notEqual(observe("first"), observe("first", 0, 1));
});

test("structured warning facts distinguish recoveries without arbitrary metadata", () => {
  for (const [code, facts] of [
    [
      "RDF_MULTIPLE_ONTOLOGY_HEADERS",
      {
        selectedOntologyIRI: "urn:a",
        candidateOntologyIRIs: ["urn:a", "urn:b"],
      },
    ],
    [
      "RDF_CROSS_CATEGORY_SUBPROPERTY",
      { subProperty: "urn:p", superProperty: "urn:q" },
    ],
    [
      "MISSING_IMPORT",
      { importIRI: IRI.create("urn:i"), documentIRI: IRI.create("urn:d") },
    ],
    [
      "RDF_PROPERTY_CATEGORY_PUNNING",
      {
        iri: "urn:p",
        declaredCategories: ["data", "object"],
        resolvedCategory: "object",
        evidence: "range",
      },
    ],
    ["RDF_NAMED_GRAPHS_IGNORED", { ignoredGraphCount: 1, ignoredQuadCount: 2 }],
  ]) {
    const observe = (change) =>
      observeFacts([], [{ code, ...facts, ...change }]);
    assert.equal(
      observe(),
      observe({ message: "private", path: "private", other: 1 }),
    );
    for (const key of Object.keys(facts))
      assert.notEqual(observe(), observe({ [key]: undefined }), key);
  }
});

test("deep unordered expressions, arity witnesses and statement annotations share the anchored mapping", () => {
  const observe = (a, b, reverse, split = false) => {
    const anchor = factory.getOWLClass(IRI.create("urn:C"));
    let expression = factory.getOWLObjectOneOf([anonymous(a), anonymous(b)]);
    const structuralKey = expression.structuralKey();
    for (let i = 0; i < 24; i++)
      expression = factory.getOWLObjectIntersectionOf([anchor, expression]);
    const predicate = factory.getRDFSLabel();
    const annotations = [a, b].map((id) =>
      factory.getOWLAnnotation(predicate, anonymous(id)),
    );
    return observeFacts(
      [factory.getOWLClassAssertionAxiom(anchor, anonymous(a))],
      [],
      [],
      {
        version: 1,
        policy: "preserve",
        roles: [],
        expressions: [expression],
        statements: [
          {
            subject: anonymous(split ? b : a),
            predicate,
            object: anonymous(b),
            annotations: reverse ? annotations.reverse() : annotations,
          },
        ],
        arityWitnesses: [
          {
            structuralKey,
            kind: "OWLObjectOneOf",
            field: "individuals",
            minimum: 1,
            originalCount: 2,
          },
        ],
      },
    );
  };
  assert.equal(observe("a", "b", false), observe("z", "b", true));
  assert.notEqual(observe("a", "b", false), observe("a", "b", false, true));
});

test("RDF cycles are document-local and search exhaustion retains no partial certificate", () => {
  const blank = (value) => ({ termType: "BlankNode", value });
  const cycle = (ids) =>
    ids.map((id, i) => ({
      subject: blank(id),
      predicate: { termType: "NamedNode", value: "urn:p" },
      object: blank(ids[(i + 1) % ids.length]),
    }));
  assert.equal(
    observeFacts([], [], cycle(["a", "b", "c"])),
    observeFacts([], [], cycle(["c", "b", "a"]).reverse()),
  );
  const spend = searchBudget();
  for (let i = 0; i < 999999; i++) spend();
  const index = referenceIndex(spend);
  const document = index.document("BlankNode");
  const hashes = [];
  for (const { subject, object } of cycle(["a", "b", "c"]))
    document.collectRdf(
      [
        ["BlankNode", subject.value],
        ["BlankNode", object.value],
      ],
      "triple",
      hashes,
    );
  assert.throws(() => index.finish(), /search exhausted/u);
  assert.deepEqual(hashes, []);
});
