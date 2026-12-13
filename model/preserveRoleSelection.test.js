/** Independent finite reference and public comparisons for DEC-130. */
import {
  IRI,
  OWLManager,
  OWL2DLProfile,
  StreamDocumentSource,
  StringDocumentSource,
} from "../index.js";
import {
  booleanChain,
  competing,
  declarations,
  disjointGroup,
  indirectBooleanSupplier,
  orders,
  preserveReader,
} from "../test/fixtures/preserveRoles.js";

const read = preserveReader({
  OWLManager,
  StreamDocumentSource,
  StringDocumentSource,
});
const factory = OWLManager.createOWLOntologyManager().getOWLDataFactory();
const data = "data",
  object = "object",
  ambiguous = "ambiguous";
const fallback = 1,
  direct = 2,
  fixed = 3;

// Finite examples only. Recompute from the supplied seeds on every removal.
// A rule names its supplier, its target, its priority and its required fact.
// The entire stage must agree before the next stage sees any of its results.
function reference(seeds, stages, removed = []) {
  const absent = new Set(removed);
  const known = new Map(Object.entries(seeds));
  const sources = new Map();
  for (const stage of stages) {
    const proposals = new Map();
    for (const [supplier, target, role, strength, premise, required] of stage) {
      if (absent.has(supplier) || known.get(premise) !== required) continue;
      if (!proposals.has(target)) proposals.set(target, []);
      proposals.get(target).push({ supplier, role, strength });
    }
    for (const [target, claims] of proposals) {
      const highest = Math.max(...claims.map((c) => c.strength));
      const winners = claims.filter((c) => c.strength === highest);
      const roles = new Set(winners.map((c) => c.role));
      known.set(target, roles.size === 1 ? winners[0].role : ambiguous);
      sources.set(target, winners.map((c) => c.supplier).sort());
    }
  }
  return { known, sources };
}

function decide(seeds, stages, target, removed = []) {
  const expected = reference(seeds, stages, removed);
  const reverse = stages.map((stage) => stage.toReversed());
  expect(reference(seeds, reverse, removed)).toEqual(expected);
  const extra = stages.map((stage, i) =>
    i === 0
      ? [...stage, ["unrelated", "elsewhere", object, fixed, "other", object]]
      : stage,
  );
  const separate = reference({ ...seeds, other: object }, extra, removed);
  expect(separate.known.get(target)).toBe(expected.known.get(target));
  expect(separate.sources.get(target)).toEqual(expected.sources.get(target));
  return expected.known.get(target);
}

const seeds = { i: object, j: data, integer: data };
const owners = [
  [
    ["r/j", "r", data, direct, "j", data],
    ["t/j", "t", data, direct, "j", data],
    ["t/i", "t", object, direct, "i", object],
    ["t/integer", "t", data, fixed, "integer", data],
  ],
  [
    ["range r", "hint", data, direct, "r", data],
    ["range t", "hint", data, direct, "t", data],
    ["range t", "hint", object, direct, "t", object],
  ],
  [
    ["m/j", "m", data, direct, "hint", data],
    ["via k", "m", object, fallback, "i", object],
  ],
];
const agree = ["t/i", "t/integer"];
const oppose = ["t/j", "t/integer"];

test("agreement retains both suppliers and survives either withdrawal", () => {
  expect(reference(seeds, owners, agree).sources.get("hint")).toEqual([
    "range r",
    "range t",
  ]);
  for (const removed of [agree, [...agree, "r/j"], [...agree, "t/j"]])
    expect(decide(seeds, owners, "hint", removed)).toBe(data);
  expect(
    decide(seeds, owners, "hint", [...agree, "r/j", "t/j"]),
  ).toBeUndefined();
  expect(decide(seeds, owners, "hint", oppose)).toBe(ambiguous);
  expect(decide(seeds, owners, "hint", [...oppose, "r/j"])).toBe(object);
  expect(decide(seeds, owners, "hint", [...oppose, "t/i"])).toBe(data);
  expect(decide(seeds, owners, "hint", ["r/j", "t/j"])).toBe(data);
});

const use = (p, f) =>
  `:s${p}${f} owl:onProperty :${p}; owl:someValuesFrom :${f} .`;
const iri = (name) => IRI.create("urn:roles:" + name);
const dp = (name) => factory.getOWLDataProperty(iri(name));
const op = (name) => factory.getOWLObjectProperty(iri(name));
const functional = (name, role) => {
  expect([object, data]).toContain(role);
  return role === data
    ? factory.getOWLFunctionalDataPropertyAxiom(dp(name))
    : factory.getOWLFunctionalObjectPropertyAxiom(op(name));
};
const range = (name) =>
  factory.getOWLDataPropertyRangeAxiom(
    dp(name),
    factory.getOWLDatatype(iri("j")),
  );
const keys = (o) => [...o.getAxioms()].map((a) => a.structuralKey()).sort();

async function accepted(rows, expected, count, base = declarations) {
  let first;
  for (const body of orders(base, rows)) {
    for (const stream of [false, true]) {
      const o = await read(body, stream);
      const observed = keys(o);
      expect(observed).toHaveLength(count);
      expect(observed).toEqual(
        expect.arrayContaining(expected.map((a) => a.structuralKey())),
      );
      first ??= observed;
      expect(observed).toEqual(first);
      const report = await new OWL2DLProfile().checkOntology(o, {
        sourceAssessment: true,
      });
      expect(report.sourceAssessment.status).toBe("invalid");
      expect(report.violations).toContainEqual(
        expect.objectContaining({ code: "RESERVED_ENTITY_IRI" }),
      );
    }
  }
  return first;
}

async function refused(rows, property, base = declarations) {
  const reason = property
    ? "RDF_AMBIGUOUS_PROPERTY_ROLE"
    : "RDF_INCOMPATIBLE_PROPERTY_ROLES";
  for (const body of orders(base, rows))
    for (const stream of [false, true])
      await expect(read(body, stream)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        reason,
        ...(property && { properties: ["urn:roles:" + property] }),
      });
}

const directUses = [use("m", "j"), use("m", "u"), use("k", "i"), use("k", "u")];
const common = [":m a owl:FunctionalProperty .", ...directUses];
const r = [":r rdfs:range :j .", use("r", "j")];
const t = [use("t", "j"), ":t rdfs:range :j ."];

test("two agreeing owners supply the same range as either surviving owner", async () => {
  for (const [extra, removed, properties] of [
    [[...r, ...t], agree, ["r", "t"]],
    [[...t, ...r], agree, ["t", "r"]],
    [r, [...agree, "t/j"], ["r"]],
    [t, [...agree, "r/j"], ["t"]],
  ]) {
    const role = decide(seeds, owners, "m", removed);
    expect(role).toBe(data);
    await accepted(
      [...common, ...extra],
      [functional("m", role), ...properties.map(range)],
      13 + properties.length * 3,
    );
  }
  for (const pair of [
    [...r, use("t", "i"), t[1]],
    [use("t", "i"), t[1], ...r],
  ])
    await refused([...common, ...pair], "r");
});

test("mutual challenges resolve together before either shared transfer", async () => {
  const competingRanges = [
    [
      ["m/j", "m", data, direct, "j", data],
      ["k/i", "k", object, direct, "i", object],
      ["m range i", "m", object, direct, "i", object],
      ["k range j", "k", data, direct, "j", data],
    ],
    [
      ["m/u", "u", data, direct, "m", data],
      ["k/u", "u", object, direct, "k", object],
    ],
  ];
  expect(decide(seeds, competingRanges, "m")).toBe(ambiguous);
  expect(decide(seeds, competingRanges, "k")).toBe(ambiguous);
  expect(decide(seeds, competingRanges, "u")).toBeUndefined();
  expect(decide(seeds, competingRanges, "u", ["m range i"])).toBe(data);
  const pair = [use("m", "j"), use("k", "i")];
  for (const first of [pair, pair.toReversed()])
    await refused([
      ...first,
      ":k rdfs:range :j .",
      ":m rdfs:range :i .",
      use("m", "u"),
      use("k", "u"),
    ]);
});

const unrelated = [
  ":yy a owl:DatatypeProperty .",
  ":yy rdfs:domain [ owl:unionOf (:v9 :w9) ] .",
  use("z", "v9"),
  use("z", "w9"),
  ":yy rdfs:subPropertyOf :zz .",
];

test("a disconnected Boolean cannot reschedule a contested chain as a positive chain", async () => {
  // The earlier direct bridge has priority in this compatibility example.
  const bridge = [
    [
      ["a/i", "a", object, direct, "i", object],
      ["c/j", "c", data, direct, "j", data],
    ],
    [
      ["a-b", "b", object, direct, "a", object],
      ["c-d", "d", data, direct, "c", data],
    ],
    [
      ["b/f", "f", object, direct, "b", object],
      ["d/h", "h", data, direct, "d", data],
    ],
    [["e/h", "e", data, direct, "h", data]],
    [["e/g", "g", data, direct, "e", data]],
    [
      ["m/f", "m", object, direct, "f", object],
      ["m/g", "m", data, fallback, "g", data],
    ],
  ];
  const role = decide(seeds, bridge, "m");
  expect(role).toBe(object);
  expect(decide(seeds, bridge, "m", ["a/i"])).toBe(data);
  const rows = [
    use("a", "i"),
    ":a rdfs:subPropertyOf :b .",
    use("b", "f"),
    use("c", "j"),
    ":c rdfs:subPropertyOf :d .",
    use("d", "h"),
    use("e", "h"),
    use("e", "g"),
    ":m a owl:FunctionalProperty .",
    use("m", "f"),
    use("m", "g"),
  ];
  const required = [
    functional("m", role),
    factory.getOWLSubObjectPropertyOfAxiom(op("a"), op("b")),
    factory.getOWLSubDataPropertyOfAxiom(dp("c"), dp("d")),
  ];
  const original = await accepted(rows, required, 23);
  let augmented;
  for (const layout of [rows, rows.with(7, rows[10]).with(10, rows[7])]) {
    const result = await accepted(
      [...layout, ...unrelated],
      [
        ...required,
        factory.getOWLSubDataPropertyOfAxiom(dp("yy"), dp("zz")),
        factory.getOWLDataPropertyDomainAxiom(
          dp("yy"),
          factory.getOWLObjectUnionOf(
            ["v9", "w9"].map((name) => factory.getOWLClass(iri(name))),
          ),
        ),
      ],
      30,
    );
    expect(result).toEqual(expect.arrayContaining(original));
    augmented ??= result;
    expect(result).toEqual(augmented);
  }
});

test("a property's own domain cannot withhold an independent class declaration", async () => {
  const rows = [
    ":k a owl:FunctionalProperty .",
    ...competing,
    ":s owl:equivalentClass :i .",
    use("r", "s"),
  ];
  const independent = [
    [
      ["domain", "domain i", object, direct, "i", object],
      ["unseeded", "s", object, direct, "s", object],
    ],
    [
      ["k/i", "k", object, direct, "i", object],
      ["k/j", "k", data, direct, "j", data],
    ],
  ];
  expect(decide(seeds, independent, "s")).toBeUndefined();
  for (const removed of [[], ["domain"]])
    expect(decide(seeds, independent, "k", removed)).toBe(ambiguous);
  for (const extra of [[], [":k rdfs:domain :i ."]])
    await refused([...rows, ...extra], "k");
});

test("a surviving anchored restriction can qualify a range owner through its filler", async () => {
  const stages = [
    [["r/s", "s", data, fixed, "r", data]],
    [["t/s", "t", data, direct, "s", data]],
    [["t range", "hint", data, direct, "t", data]],
    owners[2],
  ];
  expect(decide({ r: data }, stages, "hint", ["r/s"])).toBeUndefined();
  const rows = [
    ...common,
    ":t rdfs:range :j .",
    use("t", "s"),
    ":r a owl:DatatypeProperty .",
    use("r", "s"),
  ];
  let original;
  for (const extra of [[], [":s a rdfs:Datatype ."]]) {
    const role = decide(
      { ...seeds, r: data, ...(extra.length && { s: data }) },
      stages,
      "m",
    );
    expect(role).toBe(data);
    const observed = await accepted(
      [...rows, ...extra],
      [functional("m", role), range("t")],
      19 + extra.length,
    );
    original ??= observed;
    expect(observed).toEqual(expect.arrayContaining(original));
  }
});

test("an outranked property use cannot invalidate the winner at a range reader", async () => {
  const rows = [
    ...directUses,
    ":q a owl:FunctionalProperty .",
    use("q", "u"),
    ":t rdfs:range :j .",
  ];
  const integer = ":stint owl:onProperty :t; owl:someValuesFrom xsd:integer .";
  const stages = [
    ...owners,
    [
      ["m/u", "u", data, direct, "m", data],
      ["k/u", "u", object, direct, "i", object],
    ],
  ];
  for (const [extra, removed] of [
    [[], ["t/i"]],
    [[use("t", "i")], []],
  ]) {
    expect(decide(seeds, stages, "u", ["r/j", "t/j", ...removed])).toBe(
      ambiguous,
    );
    const input = [...rows, ...extra, integer, ":t a owl:FunctionalProperty ."];
    await refused(input, "q");
    await refused([...input, ":t a owl:DatatypeProperty ."], "q");
  }
});

test("an earlier anchored filler excludes a weaker sibling claim", async () => {
  const stages = [
    [
      ["r/s", "s", data, fixed, "r", data],
      ["k/s", "s", object, direct, "k", object],
      ["r/u", "u", data, fixed, "r", data],
    ],
    [
      ["m/s class", "m", object, direct, "s", object],
      ["m/s data", "m", data, direct, "s", data],
      ["m/u", "m", data, direct, "u", data],
    ],
  ];
  const sources = { r: data, k: object };
  expect(decide(sources, stages, "m", ["r/s"])).toBe(ambiguous);
  const role = decide(sources, stages, "m");
  expect(role).toBe(data);
  const rows = [
    ":r a owl:DatatypeProperty .",
    ":m a owl:FunctionalProperty .",
    use("k", "i"),
    use("k", "s"),
    use("r", "u"),
    use("m", "s"),
    use("m", "u"),
  ];
  for (const base of [
    declarations,
    declarations.replace(":j a rdfs:Datatype .", ""),
  ]) {
    await refused(rows, "m", base);
    await accepted(
      [...rows, use("r", "s")],
      [functional("m", role)],
      base === declarations ? 18 : 17,
      base,
    );
  }
});

test("direct and indirect Boolean controls keep their distinct grounding", async () => {
  const directSource = [
    [
      ["h expression", "union", object, fixed, "h", object],
      ["first link", "p1", data, direct, "p0", data],
    ],
    [["operand", "f3", object, fixed, "union", object]],
    [
      ["direct", "q3", object, fixed, "f3", object],
      ["chain", "q3", data, direct, "p1", data],
    ],
  ];
  const indirectSource = [
    [
      ["t/i", "hh", object, direct, "i", object],
      ["data path", "p3", data, direct, "p1", data],
    ],
    [
      ["hh-h", "h", object, direct, "hh", object],
      ["chain", "q3", data, direct, "p3", data],
    ],
    [["h expression", "union", object, direct, "h", object]],
  ];
  const supplied = { p1: data, i: object };
  expect(decide(supplied, indirectSource, "h")).toBe(object);
  expect(decide(supplied, indirectSource, "h", ["t/i"])).toBeUndefined();
  expect(
    decide({ h: object, p0: data }, directSource, "q3", ["h expression"]),
  ).toBe(data);
  for (const [rows, role, count] of [
    [booleanChain, decide({ h: object, p0: data }, directSource, "q3"), 28],
    [
      [...booleanChain.slice(1), ...indirectBooleanSupplier],
      decide(supplied, indirectSource, "q3"),
      31,
    ],
  ]) {
    const control = await accepted(rows, [functional("q3", role)], count);
    const augmented = await accepted(
      [disjointGroup, ...rows],
      [functional("q3", role)],
      count + 3,
    );
    expect(augmented).toEqual(expect.arrayContaining(control));
  }
  await refused(
    [
      ...booleanChain.slice(1),
      indirectBooleanSupplier[0],
      indirectBooleanSupplier[2],
    ],
    "h",
  );
});
