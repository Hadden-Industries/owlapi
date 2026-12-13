/** Independent finite examples for the preserve-mode decision contract (DEC-122–125). */
import {
  IRI,
  OWLManager,
  OWL2DLProfile,
  StreamDocumentSource,
  StringDocumentSource,
} from "../index.js";
import {
  blocked,
  competing,
  corrections,
  domain,
  equivalence,
  groups,
  header,
  orders,
  other,
  pairedInputs,
  preserveReader,
  range,
} from "../test/fixtures/preserveRoles.js";

const read = preserveReader({
  OWLManager,
  StringDocumentSource,
  StreamDocumentSource,
});
const data = "data",
  object = "object";
const fact = (name, role) => name + "=" + role;
const D = (name) => fact(name, data);
const O = (name) => fact(name, object);

/**
 * A small positive proof system for these examples only. Each row says
 * which supplier can derive a conclusion from all the given facts.
 * Rebuild from scratch on every exclusion. A cycle cannot create a seed.
 * Settle an entire strength tier before consulting its weaker alternatives.
 */
function evaluate({ seeds, tiers }, removed = []) {
  const absent = new Set(removed);
  const known = new Set(seeds);
  for (const tier of tiers) {
    const eligible = tier.filter(([supplier, conclusion]) => {
      const name = conclusion.split("=")[0];
      return (
        !absent.has(supplier) && !known.has(D(name)) && !known.has(O(name))
      );
    });
    for (;;) {
      const proposed = new Set();
      for (const [, conclusion, ...premises] of eligible)
        if (!known.has(conclusion) && premises.every((p) => known.has(p)))
          proposed.add(conclusion);
      if (!proposed.size) break;
      for (const conclusion of proposed) known.add(conclusion);
    }
  }
  return (name) => {
    const candidates = [object, data].filter((role) =>
      known.has(fact(name, role)),
    );
    if (!candidates.length) return "unsupported";
    return candidates.length === 1 ? candidates[0] : "ambiguous";
  };
}

test("reference recomputes alternatives, opposed votes and seedless cycles", () => {
  const example = {
    seeds: [D("x"), D("y"), O("z")],
    tiers: [
      [
        ["first", D("p"), D("x")],
        ["second", D("p"), D("y")],
        ["forward", D("t"), D("p")],
        ["return", D("p"), D("t")],
        ["opposite", O("p"), O("z")],
      ],
    ],
  };
  expect(evaluate(example)("p")).toBe("ambiguous");
  expect(evaluate(example, ["first", "second"])("p")).toBe(object);
  expect(evaluate(example, ["opposite"])("p")).toBe(data);
  expect(evaluate(example, ["opposite", "first"])("t")).toBe(data);
  expect(evaluate(example, ["opposite", "first", "second"])("p")).toBe(
    "unsupported",
  );
  expect(evaluate(example, ["opposite", "first", "second"])("t")).toBe(
    "unsupported",
  );
  expect(
    evaluate({ ...example, tiers: [example.tiers[0].toReversed()] })("p"),
  ).toBe("ambiguous");
});

// Use the two ends of the chain as independent suppliers. The Boolean
// restriction types f3 directly. An arrival from f2 is only a fallback.
const chain = {
  seeds: [D("p0"), O("h")],
  tiers: [
    [
      ["restriction", O("union"), O("h")],
      ["operand", O("f3"), O("union")],
      ["x3", O("q3"), O("f3")],
      ["link3", O("p3"), O("q3")],
      ["y3", O("p4"), O("f3")],
    ],
    Array.from({ length: 3 }, (_, i) => [
      ["link" + i, D("q" + i), D("p" + i)],
      ["x" + i, D("f" + i), D("q" + i)],
      ["y" + i, D("p" + (i + 1)), D("f" + i)],
    ]).flat(),
    [["link3", D("q3"), D("p3")]],
  ],
};
const withdrawal = {
  seeds: [D("string")],
  tiers: [
    [
      ["group", D("q"), D("string")],
      ["group/a", D("a"), D("q")],
      ["group/b", D("b"), D("q")],
      ["via b", D("p"), D("b")],
      ["domain", O("a"), D("p")],
      ["via a", D("p"), D("a")],
      ["via a", O("p"), O("a")],
    ],
  ],
};
// The independently typed class use remains eligible while the datatype
// use has a conditional equivalent. This is a local compatibility rule.
const builtin = {
  seeds: [O("i"), D("j"), D("string")],
  tiers: [
    [
      ["equivalent", D("equivalent j"), D("string")],
      ["specific", O("k"), O("i"), D("equivalent j")],
    ],
    [["alternative", D("k"), D("j")]],
  ],
};
const references = [chain, withdrawal, builtin];

// Each equivalence supplies the same category already declared at its target.
// Neither conditional use can take precedence over the other.
const fillerChoices = [
  ["class use", O("k"), O("i")],
  ["datatype use", D("k"), D("j")],
];
const conditionalFillers = {
  seeds: [O("c"), D("string")],
  tiers: [
    [
      ["class equivalent", O("i"), O("c")],
      ["datatype equivalent", D("j"), D("string")],
    ],
    fillerChoices,
  ],
};

test("the finite reference finds a tie in both directions and keeps independent data witnesses", () => {
  expect(evaluate(conditionalFillers)("k")).toBe("ambiguous");
  expect(
    evaluate({
      ...conditionalFillers,
      tiers: [conditionalFillers.tiers[0], fillerChoices.toReversed()],
    })("k"),
  ).toBe("ambiguous");

  const graph = {
    seeds: [...conditionalFillers.seeds, D("integer")],
    tiers: [
      [
        ["range", D("k"), D("integer")],
        ["related use", D("r"), D("integer")],
        ["subproperty", D("k"), D("r")],
        ["dependent echo", D("r"), D("k")],
      ],
      ...conditionalFillers.tiers,
    ],
  };
  expect(evaluate(graph, ["range"])("k")).toBe(data);
  expect(evaluate(graph, ["related use"])("k")).toBe(data);
  expect(evaluate(graph, ["range", "related use"])("k")).toBe("ambiguous");
  expect(evaluate(graph, ["range", "related use"])("r")).toBe("unsupported");
});

test("reference keeps a direct Boolean witness, a sibling output and an unconditional datatype", () => {
  expect(evaluate(chain)("q3")).toBe(object);
  expect(evaluate(chain, ["operand"])("q3")).toBe(data);
  // Challenge the use of a before removing just the disputed group
  // output. The sibling still supports p, even if q has its own declaration.
  for (const seeds of [withdrawal.seeds, [...withdrawal.seeds, D("q")]]) {
    const graph = { ...withdrawal, seeds };
    expect(evaluate(graph, ["via a"])("a")).toBe("ambiguous");
    const surviving = evaluate(graph, ["via a", "group/a"]);
    expect(surviving("b")).toBe(data);
    expect(surviving("p")).toBe(data);
    expect(surviving("a")).toBe(object);
  }
  expect(evaluate(withdrawal, ["group/a", "via a", "group/b"])("p")).toBe(
    "unsupported",
  );
  expect(evaluate(builtin)("k")).toBe(object);
  expect(evaluate({ ...builtin, seeds: [D("j"), D("string")] })("k")).toBe(
    data,
  );
});

const iri = (name) => IRI.create("urn:roles:" + name);
const factory = OWLManager.createOWLOntologyManager().getOWLDataFactory();
const property = (name, role) => {
  expect([data, object]).toContain(role);
  return role === data
    ? factory.getOWLDataProperty(iri(name))
    : factory.getOWLObjectProperty(iri(name));
};
const functional = (name, role) =>
  role === data
    ? factory.getOWLFunctionalDataPropertyAxiom(property(name, role))
    : factory.getOWLFunctionalObjectPropertyAxiom(property(name, role));
const keys = (o) => [...o.getAxioms()].map((a) => a.structuralKey()).sort();

function extraAxioms(index) {
  if (index === 0)
    return [
      ["onProperty", "k"],
      ["someValuesFrom", "a"],
      ["someValuesFrom", "b"],
    ].map(([predicate, target]) =>
      factory.getOWLObjectPropertyAssertionAxiom(
        factory.getOWLObjectProperty(
          IRI.create("http://www.w3.org/2002/07/owl#" + predicate),
        ),
        factory.getOWLNamedIndividual(iri("g")),
        factory.getOWLNamedIndividual(iri(target)),
      ),
    );
  if (index === 1) return [factory.getOWLDeclarationAxiom(property("q", data))];
  return [
    factory.getOWLAnnotationAssertionAxiom(
      factory.getRDFSLabel(),
      iri("e"),
      factory.getOWLLiteral("test"),
    ),
  ];
}

/** Assert the actual decision and the named assertions separately from profile validity. */
async function observe(o, expected, assertions) {
  const observed = keys(o);
  for (const axiom of expected)
    expect(observed).toContain(axiom.structuralKey());
  expect(o.getAxiomsByType("OWLObjectPropertyAssertionAxiom").size).toBe(
    assertions,
  );
  const assessment = await new OWL2DLProfile().checkOntology(o, {
    sourceAssessment: true,
  });
  expect(assessment.sourceAssessment.status).toBe("invalid");
  expect(assessment.violations).toContainEqual(
    expect.objectContaining({ code: "RESERVED_ENTITY_IRI" }),
  );
  return observed;
}

const decisions = [
  (role) => [
    functional("q3", role("q3")),
    ...Array.from({ length: 4 }, (_, i) => {
      const sub = property("p" + i, role("p" + i)),
        sup = property("q" + i, role("q" + i));
      return role("q" + i) === object
        ? factory.getOWLSubObjectPropertyOfAxiom(sub, sup)
        : factory.getOWLSubDataPropertyOfAxiom(sub, sup);
    }),
  ],
  (role) => [
    factory.getOWLDataPropertyDomainAxiom(
      property("p", role("p")),
      factory.getOWLClass(iri("a")),
    ),
  ],
  (role) => [functional("k", role("k"))],
];

test.each(corrections.map((c, i) => [c.name, c, i]))(
  "%s follows surviving evidence in the control and augmentation",
  async (_name, c, index) => {
    const additional = extraAxioms(index).map((a) => a.structuralKey());
    let control;
    for (const augmented of [false, true]) {
      const graph = references[index];
      const facts =
        index === 1 && augmented
          ? { ...graph, seeds: [...graph.seeds, D("q")] }
          : graph;
      const expected = decisions[index](
        evaluate(facts, index === 1 ? ["via a", "group/a"] : []),
      );
      const inputs = pairedInputs(c, augmented);
      expect(new Set(inputs).size).toBe(inputs.length);
      for (const input of inputs) {
        for (const stream of [false, true]) {
          const o = await read(input, stream);
          const observed = await observe(
            o,
            expected,
            [16, 10, 4][index] + (index === 0 && augmented ? 3 : 0),
          );
          control ??= observed;
          expect(observed).toEqual(
            augmented ? [...control, ...additional].sort() : control,
          );
        }
      }
    }
  },
);

test("a second named class witness retains the functional role and both assertions", async () => {
  const source = pairedInputs(corrections[2], false)[0];
  const subject = factory.getOWLNamedIndividual(iri("another"));
  const expected = [
    ["onProperty", "k"],
    ["someValuesFrom", "i"],
  ].map(([predicate, target]) =>
    factory
      .getOWLObjectPropertyAssertionAxiom(
        factory.getOWLObjectProperty(
          IRI.create("http://www.w3.org/2002/07/owl#" + predicate),
        ),
        subject,
        factory.getOWLNamedIndividual(iri(target)),
      )
      .structuralKey(),
  );
  for (const stream of [false, true]) {
    const control = await read(source, stream);
    const more = await read(
      source + "\n:another owl:onProperty :k; owl:someValuesFrom :i .",
      stream,
    );
    expect(
      await observe(more, [functional("k", evaluate(builtin)("k"))], 6),
    ).toEqual([...keys(control), ...expected].sort());
  }
});

// Only the admissible dependencies are listed. For instance the linked
// property's own domain is excluded from evidence for its category.
const domainProof = [
  ["specific", D("h"), D("string")],
  ["domain", O("b"), D("h")],
  ["use", O("q"), O("b")],
];
const classEquivalence = () =>
  factory.getOWLEquivalentClassesAxiom([
    factory.getOWLClass(iri("a")),
    factory.getOWLClass(iri("b")),
  ]);
const originals = [
  {
    name: "contested range",
    axioms: (role) => [
      factory.getOWLObjectPropertyRangeAxiom(
        property("k", role("k")),
        factory.getOWLClass(iri("a")),
      ),
      classEquivalence(),
    ],
    inputs: orders(`${range} ${domain} ${equivalence}`, competing),
    seeds: [D("string"), O("i"), D("j")],
    tiers: [
      [
        ...domainProof,
        ["equivalence", O("a"), O("b")],
        ["range", O("k"), O("a")],
      ],
      [
        ["class", O("k"), O("i")],
        ["datatype", D("k"), D("j")],
        ["group", D("q"), D("string")],
      ],
    ],
    kind: object,
    count: 15,
  },
  {
    name: "blocked fillers",
    inputs: orders(
      `${header} ${other} :h rdfs:domain :c . :z owl:onProperty :h; owl:someValuesFrom xsd:string .`,
      blocked,
    ),
    seeds: [D("p"), D("string")],
    tiers: [
      [
        ["domain of h", O("c"), D("string")],
        ["specific use", O("k"), O("c")],
        ["domain of k", O("b"), O("k")],
        ["p supplies a", D("a"), D("p")],
        ["equivalent", D("b"), D("a")],
        ["class", O("q"), O("b")],
        ["datatype", D("q"), D("b")],
      ],
    ],
    kind: "ambiguous",
  },
  {
    name: "opposing groups",
    axioms: () => [classEquivalence()],
    inputs: orders(`${header} ${domain} ${equivalence}`, groups),
    seeds: [D("string"), D("p"), O("r")],
    tiers: [
      domainProof,
      [
        ["first group", D("q"), D("p")],
        ["second group", O("q"), O("r")],
      ],
    ],
    kind: object,
    count: 14,
  },
  {
    name: "linked subproperty",
    axioms: (role) => [
      factory.getOWLSubDataPropertyOfAxiom(
        property("q", role("q")),
        property("h", role("h")),
      ),
      factory.getOWLDataPropertyDomainAxiom(
        property("h", role("h")),
        factory.getOWLClass(iri("b")),
      ),
    ],
    inputs: orders("", [header, domain, other, ":q rdfs:subPropertyOf :h ."]),
    seeds: [D("string"), O("i")],
    tiers: [
      [
        ["independent use", D("h"), D("string")],
        ["component", D("q"), D("h")],
      ],
      [["conditional", O("h"), O("i")]],
    ],
    kind: data,
    count: 10,
  },
];
test.each(originals)(
  "$name retains its independently supported result",
  async (scenario) => {
    const role = evaluate(scenario);
    expect(role("q")).toBe(scenario.kind);
    let first;
    for (const body of scenario.inputs)
      for (const stream of [false, true]) {
        if (scenario.kind === "ambiguous") {
          await expect(read(body, stream)).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
          });
          continue;
        }
        const observed = await observe(
          await read(body, stream),
          [functional("q", role("q")), ...scenario.axioms(role)],
          scenario.count,
        );
        first ??= observed;
        expect(observed).toEqual(first);
      }
  },
);
