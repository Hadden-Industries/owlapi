import { expect, jest, test } from "@jest/globals";
import {
  traversalCases,
  prefixes,
} from "../../test/fixtures/javaRdfTraversal.js";
import { traversalInventory } from "../../util/owlapi-reference/java-traversal-observation.mjs";
import { observeDirect as original } from "../../util/owlapi-reference/java-traversal-direct.mjs";
import {
  OWL_VOCABULARY as owl,
  RDF_VOCABULARY as rdf,
  XSD_VOCABULARY as xsd,
  RDFS_VOCABULARY as rdfs,
} from "../rdfjs/vocabulary.js";

// Complete structural tuples from the release observations. Keep the shape
// independent of the translator's constructors, RDF roles and key helpers.
const name = (local) => (local.includes(":") ? local : "urn:roles:" + local);
const iri = (local) => ["IRI", name(local)];
const entity = (kind, local) => ["OWL" + kind, iri(local)];
const op = (local) => entity("ObjectProperty", local);
const dp = (local) => entity("DataProperty", local);
const individual = (local) => entity("NamedIndividual", local);
const ax = (kind, ...operands) => ["OWL" + kind + "Axiom", ...operands, []];
const declaration = (kind, local) => ax("Declaration", entity(kind, local));
const chain = (head) => ax("SubPropertyChainOf", [op("q"), op("p")], op(head));
const functional = ax("FunctionalObjectProperty", op("q"));
const range = (property, target) =>
  ax("ObjectPropertyRange", op(property), entity("Class", target));
const dataRange = (property) =>
  ax("DataPropertyRange", dp(property), entity("Datatype", xsd.string));
const named = (value) => ({ termType: "NamedNode", value: name(value) });
const residual = {
  subject: named("q"),
  predicate: named(rdf.type),
  object: named(owl.FunctionalProperty),
};
const group = [
  declaration("ObjectProperty", owl.onProperty),
  declaration("ObjectProperty", owl.someValuesFrom),
  declaration("Class", "i"),
  declaration("Datatype", "j"),
  declaration("DataProperty", "p"),
  ax("AnnotationPropertyDomain", entity("AnnotationProperty", "q"), iri("a")),
];
const expected = new Map();
for (const id of ["group-0", "group-2", "groupZ-0", "groupZ-2"])
  expected.set(id, [group, true]);
expected.set("E4-group", [[...group, range("r", "i"), dataRange("r")], true]);
for (const id of ["J10", "R5"]) {
  const model = [
    chain("z"),
    ...Array.from({ length: 11 }, (_, i) =>
      range("f" + i, id === "J10" ? "C" : "i"),
    ),
  ];
  expected.set(id + "-none", [model, true]);
  for (const suffix of ["-f2", "-f10", "-q"])
    expected.set(id + suffix, [[...model, functional], false]);
}
expected.set("J5-transitive", [
  [
    chain("a"),
    functional,
    declaration("ObjectProperty", "a"),
    ax("TransitiveObjectProperty", op("a")),
  ],
  false,
]);
expected.set("J5-sameAs", [
  [
    chain("a"),
    functional,
    ax("SameIndividual", [individual("a"), individual("b")]),
  ],
  false,
]);
for (const [id, kind] of [
  ["sameAs", "SameIndividual"],
  ["differentFrom", "DifferentIndividuals"],
]) {
  expected.set("E9-" + id, [
    [
      chain("a"),
      declaration("ObjectProperty", "a"),
      ax(kind, [individual("p"), individual("q")]),
      dataRange("q"),
      ax("FunctionalDataProperty", dp("q")),
    ],
    false,
  ]);
}
const fixtures = traversalCases.filter((f) => expected.has(f.id));
const routes = traversalInventory(fixtures);
const seam = "../behavior/javaRdfTraversal.js";
async function withCandidate(run) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { observeDirect } =
        await import("../../util/owlapi-reference/java-traversal-direct.mjs");
      await run(observeDirect);
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

function requireModel(row, axioms, pending, quiet = false) {
  expect(row.failure).toBeNull();
  expect(row.axioms).toEqual(expect.arrayContaining(axioms));
  expect(row.axioms).toHaveLength(axioms.length);
  expect(row.annotations).toEqual([]);
  expect(row.imports).toEqual([]);
  expect(row.headerState).toBe("PARSED_ONE_HEADER");
  expect(row.guessedDeclarations).toEqual([]);
  expect(row.unparsed).toEqual(pending ? [residual] : []);
  expect(
    row.diagnostics
      .filter((d) => d.code === "RDF_UNCONSUMED_OWL_TRIPLE")
      .map((d) => d.subject),
  ).toEqual(pending && !quiet ? [name("q")] : []);
}

test("a repeat that added no RDF row resizes the actual pending map before functional dispatch", async () => {
  const entry = routes.find((x) => x.request.id === "J10-f2");
  const predecessor = await original(entry);
  requireModel(predecessor, ...expected.get("J10-none"));
  await withCandidate(async (observe) => {
    const { JavaRdfPending: Pending } = await import("./javaRdfPending.js");
    const add = Pending.prototype.add;
    const attempts = [];
    const spy = jest
      .spyOn(Pending.prototype, "add")
      .mockImplementation(function (e) {
        const retained = add.call(this, e);
        attempts.push([
          e.position,
          e.subject.term.value,
          this.resourceSize,
          this.resourceCapacity,
          retained.position,
        ]);
        return retained;
      });
    try {
      const result = await observe(entry);
      requireModel(result, ...expected.get("J10-f2"));
      expect(result.tripleCount).toBe(18);
      // Functional, chain and eleven ranges enter the root. The final hit
      // grows the root before reading an already present child and value.
      expect(attempts).toHaveLength(14);
      expect(attempts.slice(-2)).toEqual([
        [17, name("f10"), 13, 16, 17],
        [18, name("f2"), 13, 32, 9],
      ]);
    } finally {
      spy.mockRestore();
    }
  });
});

test("source visits produce the released group, class-first, padding and range models on both transports", async () => {
  expect(fixtures.map((x) => x.id).sort()).toEqual([...expected.keys()].sort());
  await withCandidate(async (observe) => {
    for (const entry of routes) {
      const { id } = entry.request;
      const result = await observe(entry);
      const [model, pending] = expected.get(id);
      const loaded = entry.request.loadAnnotationAxioms
        ? model
        : model.filter(([kind]) => kind !== "OWLAnnotationPropertyDomainAxiom");
      requireModel(result, loaded, pending, entry.mode.startsWith("quiet"));
      if (/^(?:J10|R5)-/.test(id))
        expect(result.tripleCount).toBe(id.endsWith("none") ? 17 : 18);
    }
  });
});

test("a consumed declaration does not own the bucket position of colliding pending subjects", async () => {
  await withCandidate(async (observe) => {
    const q = ":q a owl:FunctionalProperty .",
      a = ":a owl:propertyChainAxiom (:q :p) .";
    for (const chainFirst of [true, false]) {
      for (const pad of [
        "",
        ":a a owl:ObjectProperty .",
        ":q a owl:NamedIndividual .",
      ]) {
        const text =
          prefixes + [pad, ...(chainFirst ? [a, q] : [q, a])].join("\n") + "\n";
        const rows = traversalInventory([
          { id: "low-bits", text, format: "turtle" },
        ]);
        for (const entry of rows.slice(0, 2)) {
          const model = [chain("a")];
          if (!chainFirst) model.push(functional);
          if (pad)
            model.push(
              pad.startsWith(":q")
                ? declaration("NamedIndividual", "q")
                : declaration("ObjectProperty", "a"),
            );
          requireModel(await observe(entry), model, chainFirst);
        }
      }
    }
  });
});
test("released synonyms change predicates and resource objects only", async () => {
  const daml = "http://www.daml.org/2001/03/daml+oil#";
  const cls = daml + "Class";
  const cases = [
    [
      "alias-class",
      "<" + cls + "> <" + daml + "type> <" + cls + "> .",
      [declaration("Class", cls)],
    ],
    [
      "alias-subclass",
      "<" + daml + "Thing> <" + daml + "subClassOf> <" + daml + "Nothing> .",
      [
        ax(
          "SubClassOf",
          entity("Class", daml + "Thing"),
          entity("Class", owl.Nothing),
        ),
      ],
    ],
    [
      "alias-literal",
      ":s <" +
        daml +
        'label> "Rôle"^^<' +
        cls +
        "> .\n:s rdfs:seeAlso <" +
        cls +
        "> .",
      [
        ax(
          "AnnotationAssertion",
          entity("AnnotationProperty", rdfs.label),
          iri("s"),
          ["OWLLiteral", "Rôle", "", entity("Datatype", cls)],
        ),
        ax(
          "AnnotationAssertion",
          entity("AnnotationProperty", rdfs.seeAlso),
          iri("s"),
          iri(owl.Class),
        ),
      ],
    ],
  ];
  await withCandidate(async (observe) => {
    for (const [id, body, model] of cases) {
      const inputs = traversalInventory([
        { id, text: prefixes + body + "\n", format: "turtle" },
      ]);
      for (const entry of inputs.filter((item) => item.mode === "default")) {
        requireModel(await observe(entry), model, false);
      }
    }
  });
});

test("typed chain members keep the ordinary depth, list, axiom and arity boundaries", async () => {
  await withCandidate(async () => {
    const { createTurtleSyntaxAdapter } =
      await import("../parsing/rdf/n3SyntaxAdapter.js");
    const {
      OWLDataFactory,
      OWLOntologyLoaderConfiguration,
      StringDocumentSource,
    } = await import("../../index.js");
    const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
    const java = { behaviorProfileId: "java-owlapi-5.5.1" };
    const adapter = createTurtleSyntaxAdapter();
    const translator = new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory(java),
    });
    async function load(options, sequence = ":q :p") {
      const configuration = new OWLOntologyLoaderConfiguration({
        ...java,
        ...options,
      });
      const { dataset } = await adapter.parse(
        new StringDocumentSource(
          prefixes + ":z owl:propertyChainAxiom (" + sequence + ") .",
        ),
        configuration,
      );
      try {
        return await translator.translate(dataset, { configuration });
      } finally {
        dataset.release();
      }
    }
    const limits = { maxExpressionDepth: 1, maxRdfListLength: 2, maxAxioms: 1 };
    const { ontology } = await load(limits);
    expect([...ontology.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
      [chain("z")],
    );
    for (const [resource, amount] of Object.entries(limits)) {
      await expect(
        load({ ...limits, [resource]: amount - 1 }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource,
        limit: amount - 1,
      });
    }
    await expect(load(limits, ":q")).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      observed: 1,
      predicate: owl.propertyChainAxiom,
    });
  });
});

test("a long resource shared across positions has one identity after a cooperative hash", async () => {
  const large = "urn:roles:" + "A".repeat(1025),
    predicate = large + "P",
    target = large + "O";
  const text =
    prefixes +
    "<" +
    large +
    "> a owl:ObjectProperty .\n" +
    "<" +
    large +
    "> <" +
    large +
    "> <" +
    large +
    "> .\n" +
    "<" +
    large +
    "> <" +
    predicate +
    "> <" +
    target +
    "> .\n";
  const model = [
    declaration("ObjectProperty", large),
    ax(
      "ObjectPropertyAssertion",
      op(large),
      individual(large),
      individual(large),
    ),
    ax(
      "AnnotationAssertion",
      entity("AnnotationProperty", predicate),
      iri(large),
      iri(target),
    ),
  ];
  await withCandidate(async (observe) => {
    for (const entry of traversalInventory([
      { id: "long-resource", text, format: "turtle" },
    ]).slice(0, 2)) {
      requireModel(await observe(entry), model, false);
    }
  });
});

test("the full-spread collision uses the whole common fresh result", async () => {
  // Both uninstrumented routes returned all ten axioms on every cold
  // observation. Independent advanced histories can leave the type pending.
  const names = [
    "AaAaAaAa",
    "BBAaAaAa",
    "AaBBAaAa",
    "BBBBAaAa",
    "AaAaBBAa",
    "BBAaBBAa",
    "AaBBBBAa",
    "BBBBBBAa",
    "AaAaAaBB",
    "BBAaAaBB",
  ];
  const rows = names.map((key, i) => {
    if (i === 3) return ":" + key + " a owl:FunctionalProperty .";
    if (i === 6) return ":" + key + " owl:propertyChainAxiom (:BBBBAaAa :p) .";
    return ":" + key + " rdfs:range :C .";
  });
  const text = prefixes + rows.join("\n") + "\n";
  const model = names.map((key, i) => {
    if (i === 3) return ax("FunctionalObjectProperty", op(key));
    if (i === 6)
      return ax("SubPropertyChainOf", [op("BBBBAaAa"), op("p")], op(key));
    return range(key, "C");
  });
  await withCandidate(async (observe) => {
    const { JavaRdfPending: Pending } = await import("./javaRdfPending.js");
    const add = Pending.prototype.add;
    let identity = false;
    const spy = jest
      .spyOn(Pending.prototype, "add")
      .mockImplementation(function (e) {
        const retained = add.call(this, e);
        identity ||= this.identityDependent;
        return retained;
      });
    try {
      const inputs = traversalInventory([
        { id: "order-full-spread-1", text, format: "turtle" },
      ]);
      for (const entry of inputs.filter((item) => item.mode === "default")) {
        identity = false;
        requireModel(await observe(entry), model, false);
        expect(identity).toBe(true);
      }
    } finally {
      spy.mockRestore();
    }
  });
});
