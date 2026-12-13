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
  booleanChain,
  builtinUse,
  competing,
  competingSupplier,
  corrections,
  declarations,
  disjointGroup,
  domain,
  equivalence,
  groups,
  header,
  independentComponent,
  independentRange,
  indirectBooleanSupplier,
  orders,
  other,
  pairedInputs,
  preserveReader,
  propertyChain,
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
 * A negated premise tests only facts settled in an earlier tier.
 */
function evaluate({ seeds, tiers }, removed = []) {
  const absent = new Set(removed);
  const known = new Set(seeds);
  for (const tier of tiers) {
    const eligible = tier.filter(([supplier, conclusion, ...premises]) => {
      const name = conclusion.split("=")[0];
      return (
        !absent.has(supplier) &&
        !known.has(D(name)) &&
        !known.has(O(name)) &&
        premises.every(
          (premise) => !premise.startsWith("!") || !known.has(premise.slice(1)),
        )
      );
    });
    for (;;) {
      const proposed = new Set();
      for (const [, conclusion, ...premises] of eligible)
        if (
          !known.has(conclusion) &&
          premises.every((p) => p.startsWith("!") || known.has(p))
        )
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
// The role declarations remain true when either equivalence is removed.
// The extra equivalence evidence decides whether a use is conditional.
const fillerDeclarations = [O("i"), D("j"), D("string")];
const datatypeEquivalent = [
  "datatype equivalent",
  D("equivalent j"),
  D("string"),
];
const classEquivalent = ["class equivalent", O("equivalent i"), O("c")];
const directClassUse = [
  "direct class use",
  O("k"),
  O("i"),
  D("equivalent j"),
  `!${O("equivalent i")}`,
];
const fillerChoices = [
  ["conditional class use", O("k"), O("i"), O("equivalent i")],
  ["conditional datatype use", D("k"), D("j"), D("equivalent j")],
];
const declaredUses = [
  ["declared class use", O("k"), O("i")],
  ["declared datatype use", D("k"), D("j")],
];
const builtin = {
  seeds: fillerDeclarations,
  tiers: [[datatypeEquivalent], [directClassUse], fillerChoices, declaredUses],
};
const references = [chain, withdrawal, builtin];

const conditionalFillers = {
  seeds: [...fillerDeclarations, O("c")],
  tiers: [[datatypeEquivalent, classEquivalent], ...builtin.tiers.slice(1)],
};
const rangeProof = [["range", D("k"), D("integer")]];
const componentProof = [
  ["related use", D("r"), D("integer")],
  ["subproperty", D("k"), D("r")],
];
const withIntegerEvidence = (reference, proof) => ({
  seeds: [...reference.seeds, D("integer")],
  tiers: [proof, ...reference.tiers],
});

test("the finite reference keeps declarations when it withdraws a conditional supplier", () => {
  expect(evaluate(conditionalFillers)("k")).toBe("ambiguous");
  expect(
    evaluate({
      ...conditionalFillers,
      tiers: conditionalFillers.tiers.map((tier) => tier.toReversed()),
    })("k"),
  ).toBe("ambiguous");

  const surviving = evaluate(conditionalFillers, ["class equivalent"]);
  expect(surviving("i")).toBe(object);
  expect(surviving("j")).toBe(data);
  expect(surviving("equivalent i")).toBe("unsupported");
  expect(surviving("k")).toBe(evaluate(builtin)("k"));
  expect(surviving("k")).toBe(object);
});

test("the finite reference gives each independent integer witness priority over the built-in control", () => {
  const bounded = withIntegerEvidence(builtin, rangeProof);
  expect(evaluate(bounded)("k")).toBe(data);
  expect(evaluate(bounded, ["range"])("k")).toBe(object);

  const linked = withIntegerEvidence(builtin, componentProof);
  const supported = evaluate(linked);
  expect(supported("k")).toBe(data);
  expect(supported("r")).toBe(data);
  const unlinked = evaluate(linked, ["subproperty"]);
  expect(unlinked("k")).toBe(object);
  expect(unlinked("r")).toBe(data);
  const noSupplier = evaluate(linked, ["related use"]);
  expect(noSupplier("k")).toBe(object);
  expect(noSupplier("r")).toBe("unsupported");

  const cycle = withIntegerEvidence(conditionalFillers, [
    ...componentProof,
    ["dependent echo", D("r"), D("k")],
  ]);
  expect(evaluate(cycle)("k")).toBe(data);
  expect(evaluate(cycle, ["related use"])("k")).toBe("ambiguous");
  expect(evaluate(cycle, ["related use"])("r")).toBe("unsupported");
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

test("equally supported conditional fillers refuse atomically in either order", async () => {
  const rows = [...builtinUse, competingSupplier];
  const swapped = rows.with(1, rows[2]).with(2, rows[1]);
  const name = iri("root");
  const id = factory.getOWLOntologyID(name);
  const supported = evaluate(conditionalFillers)("k");
  expect(supported).toBe("ambiguous");
  for (const order of [rows, swapped]) {
    const body = orders(`${declarations} :root a owl:Ontology .`, order);
    for (const Turtle of [...body, body[0] + "\n" + order[1]]) {
      for (const stream of [false, true]) {
        const manager = OWLManager.createOWLOntologyManager();
        await expect(read(Turtle, stream, manager)).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
        });
        expect(manager.getOntology(id)).toBeUndefined();
        const resolved = await read(
          Turtle + "\n:k a owl:DatatypeProperty .",
          stream,
          manager,
        );
        expect(manager.getOntology(id)).toBe(resolved);
        await observe(resolved, [functional("k", data)], 4);
      }
    }
  }
});

test.each([
  [
    "range",
    [independentRange],
    rangeProof,
    [
      factory.getOWLDataPropertyRangeAxiom(
        property("k", data),
        factory.getOWLDatatype(
          IRI.create("http://www.w3.org/2001/XMLSchema#integer"),
        ),
      ),
    ],
    4,
  ],
  [
    "subproperty",
    independentComponent,
    componentProof,
    [
      factory.getOWLSubDataPropertyOfAxiom(
        property("k", data),
        property("r", data),
      ),
    ],
    6,
  ],
])(
  "the independent %s chooses data before a conditional filler is considered",
  async (_name, extra, proof, expected, assertions) => {
    const role = evaluate(withIntegerEvidence(builtin, proof))("k");
    const control = orders(declarations, builtinUse);
    const changed = orders(declarations, [...builtinUse, ...extra]);
    let first;
    for (const [index, body] of changed.entries()) {
      for (const stream of [false, true]) {
        await observe(
          await read(control[index], stream),
          [functional("k", evaluate(builtin)("k"))],
          4,
        );
        const observed = await observe(
          await read(body, stream),
          [functional("k", role), ...expected],
          assertions,
        );
        first ??= observed;
        expect(observed).toEqual(first);
      }
    }
  },
);

test("a related property cannot use a conclusion from the challenged role as its supplier", async () => {
  const cycle = [
    ...builtinUse,
    competingSupplier,
    independentComponent[0],
    ":k rdfs:range :untyped .",
    ":rUse owl:onProperty :r; owl:someValuesFrom :untyped .",
  ];
  for (const body of orders(declarations, cycle)) {
    for (const stream of [false, true]) {
      await expect(read(body, stream)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      });
      await observe(
        await read(body + "\n" + independentComponent[1], stream),
        [
          functional("k", data),
          factory.getOWLSubDataPropertyOfAxiom(
            property("k", data),
            property("r", data),
          ),
        ],
        8,
      );
    }
  }
});

// The stronger evidence establishes the two suppliers before either types
// their shared filler. Recompute from the surviving supplier after withdrawal.
const sharedFiller = {
  seeds: [O("class"), D("integer")],
  tiers: [
    [
      ["class witness", O("left"), O("class")],
      ["integer witness", D("right"), D("integer")],
    ],
    [
      ["left use", O("u"), O("left")],
      ["right use", D("u"), D("right")],
    ],
    [
      ["consumer", O("q"), O("u")],
      ["consumer", D("q"), D("u")],
    ],
  ],
};

test("a shared consumer requires consensus from the surviving proofs", () => {
  const resolved = evaluate(sharedFiller);
  expect(resolved("u")).toBe("ambiguous");
  expect(resolved("q")).toBe("ambiguous");
  expect(evaluate(sharedFiller, ["left use"])("q")).toBe(data);
  expect(evaluate(sharedFiller, ["right use"])("q")).toBe(object);
  expect(evaluate(sharedFiller, ["left use", "right use"])("q")).toBe(
    "unsupported",
  );
});

const kUsesU = ":sku owl:onProperty :k; owl:someValuesFrom :u .";
const rUsesU = ":sru owl:onProperty :r; owl:someValuesFrom :u .";
const classRange = [":k rdfs:range :h .", ":h a owl:Class ."];
const namedClass = (name) => factory.getOWLClass(iri(name));
const namedDatatype = (name) => factory.getOWLDatatype(iri(name));
const integer = factory.getOWLDatatype(
  IRI.create("http://www.w3.org/2001/XMLSchema#integer"),
);

test.each([
  [
    "held and grouped",
    [
      ":sri owl:onProperty :r; owl:someValuesFrom :i .",
      ":srj owl:onProperty :r; owl:someValuesFrom :j .",
      ":g owl:onProperty :k; owl:someValuesFrom :z,:w .",
      independentRange,
    ],
    data,
    17,
  ],
  ["direct and delayed", [...classRange, independentComponent[1]], object, 12],
])(
  "%s suppliers reconcile their claims before a shared consumer runs",
  async (_name, evidence, kRole, assertions) => {
    const consumer = [
      ":q a owl:FunctionalProperty .",
      ":squ owl:onProperty :q; owl:someValuesFrom :u .",
    ];
    const expectedRange =
      kRole === data
        ? factory.getOWLDataPropertyRangeAxiom(property("k", data), integer)
        : factory.getOWLObjectPropertyRangeAxiom(
            property("k", object),
            namedClass("h"),
          );
    const base = [...builtinUse, ...evidence, ...consumer];
    const roleFromK = kRole === object ? "left use" : "right use";
    const roleFromR = kRole === object ? "right use" : "left use";
    for (const [present, absent] of [
      [[kUsesU], roleFromR],
      [[rUsesU], roleFromK],
    ]) {
      const expected = evaluate(sharedFiller, [absent])("q");
      await observe(
        await read([declarations, ...base, ...present].join("\n"), false),
        [functional("q", expected), functional("k", kRole), expectedRange],
        assertions - 2,
      );
    }
    const manager = OWLManager.createOWLOntologyManager();
    const id = factory.getOWLOntologyID(iri("root"));
    let control;
    for (const pair of [
      [rUsesU, kUsesU],
      [kUsesU, rUsesU],
    ]) {
      const rows = [...builtinUse, ...pair, ...evidence, ...consumer];
      for (const body of orders(declarations, rows)) {
        for (const stream of [false, true]) {
          const named = body + "\n:root a owl:Ontology .";
          await expect(read(named, stream, manager)).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
            properties: ["urn:roles:q"],
          });
          expect(manager.getOntology(id)).toBeUndefined();
          const declared = await read(
            body + "\n:q a owl:DatatypeProperty .",
            stream,
          );
          const observed = await observe(
            declared,
            [functional("k", kRole), expectedRange, functional("q", data)],
            assertions,
          );
          control ??= observed;
          expect(observed).toEqual(control);
        }
      }
    }
    const retry = await read(
      [
        declarations,
        ...base,
        rUsesU,
        kUsesU,
        ":root a owl:Ontology . :q a owl:DatatypeProperty .",
      ].join("\n"),
      true,
      manager,
    );
    expect(manager.getOntology(id)).toBe(retry);
    expect(keys(retry)).toEqual(control);
  },
);

test.each([
  [
    "direct integer",
    [
      builtinUse[0],
      competing[0],
      ":skxsdinteger owl:onProperty :k; owl:someValuesFrom xsd:integer .",
      ":k rdfs:range :z .",
      ":z owl:equivalentClass owl:Thing .",
    ],
    [
      functional("k", data),
      factory.getOWLDataPropertyRangeAxiom(
        property("k", data),
        namedDatatype("z"),
      ),
    ],
  ],
  ["built-in equivalence", builtinUse, [functional("k", object)]],
])(
  "an annotation range cannot supply a class equivalence (%s)",
  async (_name, uses, expected) => {
    const rows = [
      ...uses,
      ":s owl:equivalentClass :i .",
      ":ap a owl:AnnotationProperty .",
    ];
    const annotation = factory.getOWLAnnotationPropertyRangeAxiom(
      factory.getOWLAnnotationProperty(iri("ap")),
      iri("s"),
    );
    let control;
    for (const addition of [[], [":ap rdfs:range :s ."]]) {
      for (const body of orders(declarations, [...rows, ...addition])) {
        for (const stream of [false, true]) {
          const observed = await observe(await read(body, stream), expected, 4);
          control ??= observed;
          expect(observed).toEqual(
            addition.length
              ? [...control, annotation.structuralKey()].sort()
              : control,
          );
        }
      }
    }
  },
);

test("a dual superproperty leaves its peer's class range decisive", async () => {
  const rows = [
    ...builtinUse,
    ...classRange,
    independentComponent[0],
    ":r a owl:ObjectProperty, owl:DatatypeProperty .",
  ];
  let control;
  for (const body of orders(declarations, rows)) {
    for (const stream of [false, true]) {
      const observed = await observe(
        await read(body, stream),
        [
          functional("k", object),
          factory.getOWLObjectPropertyRangeAxiom(
            property("k", object),
            namedClass("h"),
          ),
          factory.getOWLSubObjectPropertyOfAxiom(
            property("k", object),
            property("r", object),
          ),
        ],
        4,
      );
      control ??= observed;
      expect(observed).toEqual(control);
    }
  }
});

test("corroborating a range keeps the independent derivation from another property", async () => {
  const rows = [
    builtinUse[0],
    ...competing,
    ":ska owl:onProperty :k; owl:someValuesFrom :a .",
    ":k rdfs:range :a .",
    ":p a owl:DatatypeProperty .",
    ":p rdfs:range :a .",
  ];
  const extra = [
    factory.getOWLDeclarationAxiom(namedDatatype("v")),
    factory.getOWLDatatypeDefinitionAxiom(
      namedDatatype("v"),
      namedDatatype("a"),
    ),
  ];
  let control;
  for (const addition of [
    [],
    [":v a rdfs:Datatype; owl:equivalentClass :a ."],
  ]) {
    for (const body of orders(declarations, [...rows, ...addition])) {
      for (const stream of [false, true]) {
        const observed = await observe(
          await read(body, stream),
          [
            functional("k", data),
            ...["k", "p"].map((name) =>
              factory.getOWLDataPropertyRangeAxiom(
                property(name, data),
                namedDatatype("a"),
              ),
            ),
          ],
          6,
        );
        control ??= observed;
        expect(observed).toEqual(
          addition.length
            ? [
                ...control,
                ...extra.map((axiom) => axiom.structuralKey()),
              ].sort()
            : control,
        );
      }
    }
  }
});

test("a deferred, unopposed datatype use still challenges the shared filler", async () => {
  const suppliers = [
    ...builtinUse,
    kUsesU,
    ":srj owl:onProperty :r; owl:someValuesFrom :j .",
    rUsesU,
  ];
  let control;
  for (const body of orders(declarations, suppliers)) {
    for (const stream of [false, true]) {
      const o = await read(body, stream);
      const observed = await observe(o, [functional("k", object)], 10);
      control ??= observed;
      expect(observed).toEqual(control);
      await expect(
        read(
          body +
            "\n:q a owl:FunctionalProperty . :squ owl:onProperty :q; owl:someValuesFrom :u .",
          stream,
        ),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
        properties: ["urn:roles:q"],
      });
    }
  }
});

test.each([
  ["a direct declaration", [":s a owl:Class ."], 4],
  [
    "an independently declared property",
    [
      ":p a owl:ObjectProperty .",
      ":sps owl:onProperty :p; owl:someValuesFrom :s .",
    ],
    6,
  ],
  ["an ungrounded link", [":v owl:equivalentClass :s ."], 4],
  ["a seedless cycle", [":s owl:equivalentClass :s ."], 4],
])(
  "the class range survives %s at the equivalence source",
  async (_name, extra, assertions) => {
    const rows = [
      ":k a owl:FunctionalProperty .",
      ...competing,
      ":s owl:equivalentClass :i .",
      ...extra,
      ...classRange,
    ];
    let control;
    for (const body of orders(declarations, rows)) {
      for (const stream of [false, true]) {
        const observed = await observe(
          await read(body, stream),
          [
            functional("k", object),
            factory.getOWLObjectPropertyRangeAxiom(
              property("k", object),
              namedClass("h"),
            ),
          ],
          assertions,
        );
        control ??= observed;
        expect(observed).toEqual(control);
      }
    }
  },
);

test("an independently typed restriction supports its filler equivalence", async () => {
  const rows = [
    ":k a owl:FunctionalProperty .",
    ...competing,
    ":s owl:equivalentClass :j .",
    ":p a owl:DatatypeProperty .",
    ":X rdfs:subClassOf [ owl:onProperty :p; owl:someValuesFrom :s ] .",
    independentRange,
  ];
  let control;
  for (const body of orders(declarations, rows)) {
    for (const stream of [false, true]) {
      const observed = await observe(
        await read(body, stream),
        [
          functional("k", data),
          factory.getOWLDataPropertyRangeAxiom(property("k", data), integer),
          factory.getOWLSubClassOfAxiom(
            namedClass("X"),
            factory.getOWLDataSomeValuesFrom(
              [property("p", data)],
              namedDatatype("s"),
            ),
          ),
        ],
        4,
      );
      control ??= observed;
      expect(observed).toEqual(control);
    }
  }
});

test("a dual property's local uses cannot export an inherited hint", async () => {
  const restriction = (p, f) =>
    `:X${p}${f} rdfs:subClassOf [ owl:onProperty :${p}; owl:someValuesFrom :${f} ] .`;
  const base = [
    ":i a owl:Class .",
    ":j a rdfs:Datatype .",
    ":k a owl:DatatypeProperty .",
    ":k a owl:ObjectProperty .",
    "xsd:string owl:equivalentClass :j .",
    restriction("k", "i"),
    restriction("k", "j"),
    restriction("r", "i"),
    ":k rdfs:subPropertyOf :h .",
    ":h a owl:DatatypeProperty .",
  ];
  const pair = [restriction("k", "u"), restriction("r", "u")];
  const expected = [
    factory.getOWLSubDataPropertyOfAxiom(
      property("k", data),
      property("h", data),
    ),
    factory.getOWLSubClassOfAxiom(
      namedClass("Xkj"),
      factory.getOWLDataSomeValuesFrom(
        [property("k", data)],
        namedDatatype("j"),
      ),
    ),
    ...[
      ["k", "i"],
      ["r", "i"],
      ["k", "u"],
      ["r", "u"],
    ].map(([p, f]) =>
      factory.getOWLSubClassOfAxiom(
        namedClass("X" + p + f),
        factory.getOWLObjectSomeValuesFrom(property(p, object), namedClass(f)),
      ),
    ),
  ];
  let control;
  for (const body of orders(base.join("\n"), pair))
    for (const stream of [false, true]) {
      const observed = keys(await read(body, stream));
      expect(observed).toEqual(
        expect.arrayContaining(expected.map((a) => a.structuralKey())),
      );
      control ??= observed;
      expect(observed).toEqual(control);
    }
});

test("a held transfer cannot erase the direct supplier's claim", async () => {
  const rows = [
    ...builtinUse,
    kUsesU,
    rUsesU,
    ":q a owl:FunctionalProperty .",
    ":squ owl:onProperty :q; owl:someValuesFrom :u .",
    ...classRange,
    independentComponent[1],
    ":k rdfs:range :u .",
  ];
  for (const group of [
    [],
    [":g owl:onProperty :k; owl:someValuesFrom :z,:w ."],
  ])
    for (const body of orders(declarations, [...rows, ...group]))
      for (const stream of [false, true])
        await expect(read(body, stream)).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
          properties: ["urn:roles:q"],
        });
});

test("agreeing claims on a shared filler can settle another property's range", async () => {
  const rows = [
    rUsesU,
    ":sri owl:onProperty :r; owl:someValuesFrom :i .",
    ":p a owl:FunctionalProperty .",
    ":spi owl:onProperty :p; owl:someValuesFrom :i .",
    ":spd owl:onProperty :p; owl:someValuesFrom :d .",
    ":d a rdfs:Datatype .",
    ":p rdfs:range :u .",
  ];
  for (const extra of [[], [kUsesU]]) {
    let control;
    for (const body of orders(declarations, [...builtinUse, ...extra, ...rows]))
      for (const stream of [false, true]) {
        const observed = await observe(
          await read(body, stream),
          [
            functional("k", object),
            functional("p", object),
            factory.getOWLObjectPropertyRangeAxiom(
              property("p", object),
              namedClass("u"),
            ),
          ],
          12 + 2 * extra.length,
        );
        control ??= observed;
        expect(observed).toEqual(control);
      }
  }
});

test("an anonymous proof remains available to a separate range consumer", async () => {
  const rows = [
    ":r a owl:FunctionalProperty .",
    ":sri owl:onProperty :r; owl:someValuesFrom :i .",
    ":srj owl:onProperty :r; owl:someValuesFrom :j .",
    ":r rdfs:range :a .",
    "[owl:complementOf :i] owl:equivalentClass :a .",
    ":ska owl:onProperty :k; owl:someValuesFrom :a .",
    competing[1],
    ":k rdfs:range owl:Thing .",
  ];
  const extraRange = factory.getOWLObjectPropertyRangeAxiom(
    property("k", object),
    namedClass("a"),
  );
  let control;
  for (const extra of [[], [":k rdfs:range :a ."]])
    for (const body of orders(declarations, [...rows, ...extra]))
      for (const stream of [false, true]) {
        const observed = await observe(
          await read(body, stream),
          [
            functional("r", object),
            factory.getOWLObjectPropertyRangeAxiom(
              property("r", object),
              namedClass("a"),
            ),
          ],
          8,
        );
        control ??= observed;
        expect(observed).toEqual(
          extra.length
            ? [...control, extraRange.structuralKey()].sort()
            : control,
        );
      }
});

test("a dual peer's local range cannot settle a conditional tie", async () => {
  const rows = [
    ...builtinUse,
    competingSupplier,
    independentComponent[0],
    ":r a owl:ObjectProperty .",
    ":r a owl:DatatypeProperty .",
  ];
  for (const extra of [[], [":r rdfs:range xsd:integer ."]])
    for (const body of orders(declarations, [...rows, ...extra]))
      for (const stream of [false, true])
        await expect(read(body, stream)).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
        });
});

const rUsesJ = ":srj owl:onProperty :r; owl:someValuesFrom :j .";
const equivalenceFromS = ":s owl:equivalentClass :j .";

test("a pending domain can supply the equivalence after the shared uses settle", async () => {
  const rows = [
    competing[0],
    kUsesU,
    ":r rdfs:domain :s .",
    rUsesJ,
    rUsesU,
    equivalenceFromS,
  ];
  let control;
  for (const order of [rows, rows.with(1, rUsesU).with(4, kUsesU)])
    for (const body of orders(declarations, order))
      for (const stream of [false, true]) {
        const observed = await observe(
          await read(body, stream),
          [
            factory.getOWLObjectPropertyDomainAxiom(
              property("r", object),
              namedClass("s"),
            ),
          ],
          8,
        );
        control ??= observed;
        expect(observed).toEqual(control);
      }
});

test("split and linked uses wait for the same equivalence supplier", async () => {
  const rows = [
    ":k a owl:FunctionalProperty .",
    ...competing,
    equivalenceFromS,
    ":srs owl:onProperty :r; owl:someValuesFrom :s .",
    rUsesJ,
    ":k rdfs:domain :s .",
    independentComponent[0],
  ];
  let control;
  for (const order of [rows, rows.with(2, rUsesJ).with(5, competing[1])])
    for (const body of orders(declarations, order))
      for (const stream of [false, true]) {
        const observed = await observe(
          await read(body, stream),
          [
            functional("k", object),
            factory.getOWLObjectPropertyDomainAxiom(
              property("k", object),
              namedClass("s"),
            ),
            factory.getOWLSubObjectPropertyOfAxiom(
              property("k", object),
              property("r", object),
            ),
          ],
          8,
        );
        control ??= observed;
        expect(observed).toEqual(control);
      }
});

test.each([
  [
    "a retained restriction",
    [
      ":srv owl:onProperty :r; owl:someValuesFrom :v .",
      ":p a owl:DatatypeProperty .",
      ":spv owl:onProperty :p; owl:someValuesFrom :v .",
    ],
    ":v a rdfs:Datatype .",
  ],
  [
    "a direct integer",
    [independentComponent[1]],
    ":sri owl:onProperty :r; owl:someValuesFrom :i .",
  ],
])(
  "a waiting supplier preserves the priority of %s",
  async (_name, source, extra) => {
    const rows = [
      ...builtinUse,
      kUsesU,
      rUsesU,
      ...source,
      ":q a owl:FunctionalProperty .",
      ":squ owl:onProperty :q; owl:someValuesFrom :u .",
    ];
    for (const variation of [rows, [...rows, extra]])
      for (const body of orders(declarations, variation))
        for (const stream of [false, true])
          await expect(read(body, stream)).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
            properties: ["urn:roles:q"],
          });
  },
);

test.each([
  [
    "domain",
    ":r rdfs:domain :s .",
    independentComponent[1],
    [":r a owl:DatatypeProperty ."],
  ],
  [
    "restrictions",
    ":X rdfs:subClassOf [ owl:onProperty :r; owl:someValuesFrom owl:Thing ] .",
    ":Y rdfs:subClassOf [ owl:onProperty :r; owl:someValuesFrom :s ] .",
    [":r a owl:ObjectProperty .", ":r rdfs:range owl:Thing ."],
  ],
])(
  "a grounded %s chain activates the opposing conditional proof",
  async (_name, first, second, additions) => {
    const rows = [...builtinUse, ":s owl:equivalentClass :i .", first, second];
    const variants = [
      rows,
      ...additions.map((addition) => [...rows, addition]),
    ];
    for (const variation of variants)
      for (const body of orders(declarations, variation))
        for (const stream of [false, true])
          await expect(read(body, stream)).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
            properties: ["urn:roles:k"],
          });
  },
);

test.each([
  ["reduced", 22, 12],
  ["full", 31, 18],
])(
  "an indirect Boolean supplier preserves the %s data chain",
  async (size, total, assertions) => {
    const full = size === "full";
    const headerRows = full
      ? declarations
      : declarations.replace(":j a rdfs:Datatype .", "");
    const uses = full
      ? booleanChain.slice(1)
      : [
          booleanChain[1], // Preserve the same union list (:f3 :d).
          booleanChain[3],
          ...propertyChain(4).slice(3, -1), // p1 through x3, without y3.
        ];
    const expected = [
      functional("q3", data),
      factory.getOWLSubClassOfAxiom(
        namedClass("X"),
        factory.getOWLObjectSomeValuesFrom(
          property("h", object),
          factory.getOWLObjectUnionOf([namedClass("f3"), namedClass("d")]),
        ),
      ),
      factory.getOWLSubObjectPropertyOfAxiom(
        property("hh", object),
        property("h", object),
      ),
      ...(full ? [0, 1, 2, 3] : [1, 2, 3]).map((i) =>
        factory.getOWLSubDataPropertyOfAxiom(
          property("p" + i, data),
          property("q" + i, data),
        ),
      ),
    ];
    const extra = extraAxioms(0).map((a) => a.structuralKey());
    let control;
    for (const grouped of [false, true]) {
      const group = grouped ? [disjointGroup] : [];
      const positions = [
        [...group, ...uses, ...indirectBooleanSupplier],
        [...group, ...indirectBooleanSupplier, ...uses],
      ];
      if (grouped)
        positions.push([...indirectBooleanSupplier, ...group, ...uses]);
      for (const rows of positions) {
        const body = [headerRows, ...rows].join("\n");
        for (const stream of [false, true]) {
          const o = await read(body, stream);
          const observed = await observe(
            o,
            expected,
            assertions + (grouped ? 3 : 0),
          );
          expect(observed).toHaveLength(total + (grouped ? 3 : 0));
          control ??= observed;
          expect(observed).toEqual(
            grouped ? [...control, ...extra].sort() : control,
          );
        }
      }
    }
  },
);

test("an unrelated subproperty cannot prioritize one of two independent fillers", async () => {
  const rows = [
    ":h a owl:ObjectProperty .",
    ":X rdfs:subClassOf [ owl:onProperty :h; owl:someValuesFrom [ owl:unionOf (:f :d) ] ] .",
    ":smf owl:onProperty :m; owl:someValuesFrom :f .",
    ":smg owl:onProperty :m; owl:someValuesFrom :g .",
    ":m a owl:FunctionalProperty .",
    ":p a owl:DatatypeProperty .",
    ":spg owl:onProperty :p; owl:someValuesFrom :g .",
    ":yy a owl:DatatypeProperty .",
  ];
  for (const extra of [[], [":yy rdfs:subPropertyOf :zz ."]])
    for (const body of orders(declarations, [...rows, ...extra]))
      for (const stream of [false, true])
        await expect(read(body, stream)).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
          properties: ["urn:roles:m"],
        });
});

test("nested Boolean evidence reaches the operand before component propagation", async () => {
  for (const root of [
    ":f3",
    "[ owl:intersectionOf (:f3 :inner) ]",
    "[ owl:unionOf ([ owl:intersectionOf (:f3 :inner) ] :middle) ]",
  ]) {
    const rows = [
      ":h a owl:ObjectProperty .",
      `:X rdfs:subClassOf [ owl:onProperty :h; owl:someValuesFrom [ owl:unionOf (${root} :d) ] ] .`,
      ":p0 a owl:DatatypeProperty .",
      ":q3 a owl:FunctionalProperty .",
      ...propertyChain(4),
    ];
    for (const group of [[], [disjointGroup]]) {
      let control;
      for (const body of orders(declarations, [...group, ...rows]))
        for (const stream of [false, true]) {
          const observed = await observe(
            await read(body, stream),
            [
              functional("q3", object),
              factory.getOWLSubObjectPropertyOfAxiom(
                property("p3", object),
                property("q3", object),
              ),
            ],
            16 + 3 * group.length,
          );
          control ??= observed;
          expect(observed).toEqual(control);
        }
    }
  }
});

test.each([
  ["a parallel domain", ":r rdfs:domain :u .", 10],
  [
    "an unrelated group",
    ":g owl:onProperty :k; owl:someValuesFrom :v,:w .",
    13,
  ],
])("a pending domain survives %s", async (_name, extra, assertions) => {
  const rows = [
    ":k a owl:FunctionalProperty .",
    ...competing,
    equivalenceFromS,
    ":r rdfs:domain :s .",
    rUsesJ,
    kUsesU,
    rUsesU,
    extra,
  ];
  let control;
  for (const order of [rows, rows.with(6, rUsesU).with(7, kUsesU)])
    for (const body of orders(declarations, order))
      for (const stream of [false, true]) {
        const observed = await observe(
          await read(body, stream),
          [
            functional("k", object),
            factory.getOWLObjectPropertyDomainAxiom(
              property("r", object),
              namedClass("s"),
            ),
          ],
          assertions,
        );
        control ??= observed;
        expect(observed).toEqual(control);
      }
});

test("a property's own range leaves its independently typed use eligible", async () => {
  const rows = [
    ":k a owl:FunctionalProperty .",
    ...competing,
    ":r rdfs:range :s .",
    equivalenceFromS,
    rUsesJ,
    kUsesU,
    rUsesU,
    ":k rdfs:domain :u .",
    independentRange,
  ];
  let control;
  for (const body of orders(declarations, rows))
    for (const stream of [false, true]) {
      const observed = await observe(
        await read(body, stream),
        [
          functional("k", data),
          factory.getOWLDataPropertyRangeAxiom(property("k", data), integer),
          factory.getOWLDataPropertyRangeAxiom(
            property("r", data),
            namedDatatype("s"),
          ),
        ],
        10,
      );
      control ??= observed;
      expect(observed).toEqual(control);
    }
});

test("a pending domain can keep a shared functional supplier on its object role", async () => {
  const rows = [
    ...competing,
    equivalenceFromS,
    ":r rdfs:domain :s .",
    rUsesJ,
    kUsesU,
    rUsesU,
    disjointGroup,
    ":r a owl:FunctionalProperty .",
  ];
  let control;
  for (const order of [rows, rows.with(5, rUsesU).with(6, kUsesU)])
    for (const body of orders(declarations, order))
      for (const stream of [false, true]) {
        const observed = await observe(
          await read(body, stream),
          [
            functional("r", object),
            factory.getOWLObjectPropertyDomainAxiom(
              property("r", object),
              namedClass("s"),
            ),
          ],
          13,
        );
        control ??= observed;
        expect(observed).toEqual(control);
      }
});

test("an unsupported pending source cannot remove an equal direct vote", async () => {
  const rows = [
    ":k a owl:FunctionalProperty .",
    ...competing,
    ":s owl:equivalentClass :i .",
    ":srs owl:onProperty :r; owl:someValuesFrom :s .",
  ];
  for (const body of orders(declarations, rows))
    for (const stream of [false, true])
      await expect(read(body, stream)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
        properties: ["urn:roles:k"],
      });
});

test("a declaration on an intermediate equivalent has the same effect in both positions", async () => {
  const rows = [
    ":k a owl:FunctionalProperty .",
    competing[0],
    ":sint owl:onProperty :k; owl:someValuesFrom xsd:integer .",
    ":k rdfs:range :j .",
    ":j owl:equivalentClass :s .",
    ":s owl:equivalentClass :i .",
  ];
  const declared = ":s a owl:Class .";
  let control;
  for (const order of [
    [declarations, ...rows, declared],
    [declared, declarations, ...rows],
  ])
    for (const stream of [false, true]) {
      const observed = await observe(
        await read(order.join("\n"), stream),
        [
          functional("k", data),
          factory.getOWLDataPropertyRangeAxiom(
            property("k", data),
            namedDatatype("j"),
          ),
        ],
        4,
      );
      control ??= observed;
      expect(observed).toEqual(control);
    }
});

test("a queued fallback cannot stand in for a current supplier on the next pass", async () => {
  const rows = [
    ...builtinUse,
    ":k rdfs:domain :v .",
    kUsesU,
    rUsesU,
    ":srv owl:onProperty :r; owl:someValuesFrom :v .",
    ":spint owl:onProperty :p; owl:someValuesFrom xsd:integer .",
    ":spv owl:onProperty :p; owl:someValuesFrom :v .",
    ":v owl:equivalentClass :i .",
  ];
  let control;
  for (const body of orders(declarations, rows))
    for (const stream of [false, true]) {
      const observed = await observe(
        await read(body, stream),
        [
          functional("k", object),
          factory.getOWLObjectPropertyDomainAxiom(
            property("k", object),
            namedClass("v"),
          ),
        ],
        14,
      );
      control ??= observed;
      expect(observed).toEqual(control);
    }
});

test.each([
  [
    "a pending domain",
    [":k rdfs:domain :s .", equivalenceFromS, ":k rdfs:range :i ."],
    object,
  ],
  [
    "opposed typed ranges",
    [":k rdfs:range :s, :j .", ":s owl:equivalentClass :i ."],
    "ambiguous",
  ],
  [
    "an unsupported fallback",
    [
      ":s owl:equivalentClass :i .",
      ":srs owl:onProperty :r; owl:someValuesFrom :s .",
    ],
    data,
  ],
])(
  "a split retains the original vote strengths with %s",
  async (_name, links, expected) => {
    const uses =
      expected === data
        ? [
            competing[0],
            ":sint owl:onProperty :k; owl:someValuesFrom xsd:integer .",
          ]
        : competing;
    let control;
    for (const pair of [uses, uses.toReversed()]) {
      const rows = [":k a owl:FunctionalProperty .", ...pair, ...links];
      for (const body of orders(declarations, rows))
        for (const stream of [false, true]) {
          if (expected === "ambiguous") {
            await expect(read(body, stream)).rejects.toMatchObject({
              code: "OWL_SYNTAX_ERROR",
              reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
              properties: ["urn:roles:k"],
            });
            continue;
          }
          const observed = await observe(
            await read(body, stream),
            [functional("k", expected)],
            expected === data ? 6 : 4,
          );
          control ??= observed;
          expect(observed).toEqual(control);
        }
    }
  },
);

test("a Boolean supplier can reach its operands through a subproperty", async () => {
  const pair = [
    ":smf owl:onProperty :m; owl:someValuesFrom :f .",
    ":smg owl:onProperty :m; owl:someValuesFrom :g .",
  ];
  const base = [
    ":hh a owl:ObjectProperty; rdfs:subPropertyOf :h .",
    ":X rdfs:subClassOf [ owl:onProperty :h; owl:someValuesFrom [ owl:unionOf (:f :d) ] ] .",
    ":m a owl:FunctionalProperty .",
    ":p a owl:DatatypeProperty .",
    ":spg owl:onProperty :p; owl:someValuesFrom :g .",
    ":spf owl:onProperty :p; owl:someValuesFrom :f .",
    ":yy a owl:DatatypeProperty .",
  ];
  let control;
  for (const uses of [pair, pair.toReversed()])
    for (const body of orders(declarations, [
      ...base.slice(0, 2),
      ...uses,
      ...base.slice(2),
    ]))
      for (const stream of [false, true]) {
        const observed = await observe(
          await read(body, stream),
          [
            functional("m", data),
            factory.getOWLSubObjectPropertyOfAxiom(
              property("hh", object),
              property("h", object),
            ),
          ],
          8,
        );
        control ??= observed;
        expect(observed).toEqual(control);
      }
});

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
