import { jest } from "@jest/globals";
import {
  IRI,
  OWL2DLProfile,
  OWLManager,
  StreamDocumentSource,
  StringDocumentSource,
} from "../index.js";
import { RoleProofIndex } from "../internal/mapping/roleProofIndex.js";

import {
  prefixes,
  header,
  domain,
  other,
  equivalence,
  dataRange,
  competing,
  range,
  groups,
  declarations,
  disjointGroup,
  orders,
  dormant,
  blocked,
  preserveReader,
  propertyChain,
  tailBooleanChain,
} from "../test/fixtures/preserveRoles.js";

const read = preserveReader({
  OWLManager,
  StreamDocumentSource,
  StringDocumentSource,
});

const namedUse = (property, filler) =>
  `:s${property}${filler} owl:onProperty :${property}; owl:someValuesFrom :${filler} .`;

function positiveChain(width) {
  return [
    ":p0 a owl:DatatypeProperty .",
    `:p${width} a owl:FunctionalProperty .`,
    ...propertyChain(width),
  ];
}

function disconnectedChain(width) {
  return [
    ...positiveChain(width),
    ":yy a owl:DatatypeProperty .",
    ":yy rdfs:domain [ owl:unionOf (:v :w) ] .",
    namedUse("z", "v"),
    namedUse("z", "w"),
    ":yy rdfs:subPropertyOf :zz .",
  ];
}

test.each([
  ["plain", positiveChain, 6, 0, 0],
  ["tail", tailBooleanChain, 11, 3, 1],
  ["disconnected", disconnectedChain, 13, 4, 1],
])(
  "the %s positive chain stays incremental",
  async (_name, source, extraAxioms, extraAssertions, extraLinks) => {
    const proto = RoleProofIndex.prototype;
    const has = proto.has;
    let lookups = 0;
    const passes = jest.spyOn(proto, "beginPass");
    // Avoid retaining every lookup argument as a spy call.
    proto.has = function (fact) {
      lookups++;
      return has.call(this, fact);
    };
    try {
      const previous = new Map();
      for (const width of [32, 64]) {
        const body = [declarations, ...source(width)].join("\n");
        let control;
        for (const stream of [false, true]) {
          passes.mockClear();
          lookups = 0;
          const o = await read(body, stream);
          expect(passes.mock.calls.length).toBeLessThanOrEqual(25);
          if (width === 64) {
            expect(lookups).toBeLessThanOrEqual(98977);
            expect(lookups).toBeLessThanOrEqual(previous.get(stream) * 2.3);
          }
          previous.set(stream, lookups);
          expect(o.getAxiomCount()).toBe(5 * width + extraAxioms);
          expect(o.getAxiomsByType("OWLSubDataPropertyOfAxiom").size).toBe(
            width + extraLinks,
          );
          expect(o.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size).toBe(
            1,
          );
          expect(
            o.getAxiomsByType("OWLObjectPropertyAssertionAxiom").size,
          ).toBe(4 * width + extraAssertions);
          const keys = [...o.getAxioms()].map((a) => a.structuralKey()).sort();
          control ??= keys;
          expect(keys).toEqual(control);
        }
      }
    } finally {
      passes.mockRestore();
      proto.has = has;
    }
  },
);

test.each([
  ["replaceBatch", "abort"],
  ["replaceBatch", "deadline"],
  ["withdrawOutputs", "abort"],
  ["withdrawOutputs", "deadline"],
])(
  "%s observes %s during preserve-mode resolution",
  async (method, interruption) => {
    const rows = method === "replaceBatch" ? tailBooleanChain(8) : dormant;
    const body = [":root a owl:Ontology .", declarations, ...rows].join("\n");
    const manager = OWLManager.createOWLOntologyManager();
    const id = manager
      .getOWLDataFactory()
      .getOWLOntologyID(IRI.create("urn:roles:root"));
    const source = new StringDocumentSource(prefixes + "\n" + body, {
      format: "turtle",
    });
    const controller = new AbortController();
    const reason = new Error("stop preserve-mode resolution");
    let triggered = false;
    let elapsed = 0;
    const now = jest
      .spyOn(globalThis.performance, "now")
      .mockImplementation(() => elapsed);
    const proto = RoleProofIndex.prototype;
    const original = proto[method];
    const operation = jest.spyOn(proto, method).mockImplementation(function (
      entries,
      ...rest
    ) {
      if (!triggered && entries.size) {
        triggered = true;
        if (interruption === "abort") controller.abort(reason);
        else elapsed = 101;
      }
      return original.call(this, entries, ...rest);
    });
    try {
      const result = manager.loadOntologyFromOntologyDocument(source, {
        parsingMode: "preserve",
        signal: controller.signal,
        timeoutMs: 100,
      });
      if (interruption === "abort") await expect(result).rejects.toBe(reason);
      else
        await expect(result).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "timeoutMs",
        });
      expect(triggered).toBe(true);
      expect(manager.getOntology(id)).toBeUndefined();
    } finally {
      operation.mockRestore();
      now.mockRestore();
    }
    const retry = await read(body, false, manager);
    expect(manager.getOntology(id)).toBe(retry);
  },
);

async function expectModel(inputs, kinds) {
  let first;
  for (const body of inputs) {
    for (const stream of [false, true]) {
      const o = await read(body, stream);
      for (const [kind, count] of Object.entries(kinds))
        expect(o.getAxiomsByType(kind).size).toBe(count);
      const keys = [...o.getAxioms()].map((a) => a.structuralKey()).sort();
      first ??= keys;
      expect(keys).toEqual(first);
      const report = await new OWL2DLProfile().checkOntology(o, {
        sourceAssessment: true,
      });
      expect(report.sourceAssessment.status).toBe("invalid");
      expect(report.violations).toContainEqual(
        expect.objectContaining({ code: "RESERVED_ENTITY_IRI" }),
      );
    }
  }
}

// Pair a consumer swap with reversal of the remaining statements. Each
// named use contributes exactly two assertions.
const sharedUses = [namedUse("k", "u"), namedUse("r", "u")];
const memberUses = [
  namedUse("m", "f"),
  namedUse("m", "g"),
  ":m a owl:FunctionalProperty .",
];
const booleanUse =
  ":X rdfs:subClassOf [ owl:onProperty :h; owl:someValuesFrom [ owl:unionOf (:f :d) ] ] .";
const indirectSource = [namedUse("hh", "i"), ":hh rdfs:subPropertyOf :h ."];
const waitingPair = [namedUse("p", "g"), namedUse("p", "f")];

test.each([
  [
    "the consumers of a direct range",
    [
      ":k a owl:FunctionalProperty .",
      competing[1],
      namedUse("r", "j"),
      ":r rdfs:range :j; rdfs:domain :s .",
    ],
    [namedUse("k", "s"), namedUse("r", "s")],
    [],
    {
      OWLFunctionalDataPropertyAxiom: 1,
      OWLDataPropertyDomainAxiom: 1,
      OWLDataPropertyRangeAxiom: 1,
    },
  ],
  [
    "a declared Boolean source with a competing range",
    [
      ":hh a owl:ObjectProperty; rdfs:subPropertyOf :h .",
      booleanUse,
      ...memberUses,
      namedUse("p", "j"),
    ],
    waitingPair,
    [":yy a owl:DatatypeProperty .", ":m rdfs:range :g ."],
    { OWLFunctionalDataPropertyAxiom: 1, OWLDataPropertyRangeAxiom: 1 },
  ],
  [
    "an indirect Boolean source and competing property uses",
    [...indirectSource, booleanUse, ...memberUses, namedUse("p", "j")],
    waitingPair,
    [":yy a owl:DatatypeProperty ."],
    { OWLFunctionalDataPropertyAxiom: 1 },
  ],
  [
    "a postponed domain vote without an independent supplier",
    [
      ...competing,
      ":s owl:equivalentClass :j .",
      ":r rdfs:domain :j .",
      namedUse("r", "j"),
    ],
    sharedUses,
    [disjointGroup, ":r a owl:FunctionalProperty .", namedUse("p", "s")],
    { OWLFunctionalObjectPropertyAxiom: 1, OWLObjectPropertyDomainAxiom: 1 },
  ],
  [
    "an independent class range through a temporarily dual filler",
    [":k a owl:FunctionalProperty .", competing[0]],
    [competing[1], namedUse("r", "j")],
    [
      ":s owl:equivalentClass :j .",
      ":r rdfs:domain :s .",
      ...sharedUses,
      ":r rdfs:domain :u .",
      ":k rdfs:range :i .",
    ],
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLObjectPropertyDomainAxiom: 2,
      OWLObjectPropertyRangeAxiom: 1,
    },
  ],
])(
  "settles %s before any newly awakened transfer",
  async (_name, before, pair, after, expected) => {
    const inputs = [pair, pair.toReversed()].flatMap((order) =>
      orders(declarations, [...before, ...order, ...after]),
    );
    await expectModel(inputs, expected);
  },
);

test("using the same term for a domain and range requires a class", async () => {
  const rows = [
    ":k a owl:FunctionalProperty .",
    ...competing,
    ":k rdfs:domain :s .",
    ":s owl:equivalentClass :j .",
    ":k rdfs:range :s .",
  ];
  for (const extra of [[], [":s a owl:Class ."]])
    await expectModel(orders(declarations, [...rows, ...extra]), {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLObjectPropertyDomainAxiom: 1,
      OWLObjectPropertyRangeAxiom: 1,
    });
});

test("an unrelated component cannot start an additional replay of Boolean consumers", async () => {
  const rows = [
    ...indirectSource,
    booleanUse.replace("(:f", "(:s"),
    ":s owl:equivalentClass :f .",
    ...memberUses,
    ":p a owl:DatatypeProperty .",
    ...waitingPair,
    ":yy a owl:DatatypeProperty .",
    ":yy rdfs:domain [ owl:unionOf (:v :w) ] .",
    namedUse("z", "v"),
    namedUse("z", "w"),
  ];
  for (const extra of [[], [":yy rdfs:subPropertyOf :zz ."]])
    await expectModel(orders(declarations, [...rows, ...extra]), {
      OWLFunctionalDataPropertyAxiom: 1,
      OWLSubDataPropertyOfAxiom: extra.length,
    });
});

test("a reflexive edge supplies no new Boolean priority", async () => {
  const rows = [
    ":h a owl:ObjectProperty .",
    booleanUse,
    ...memberUses,
    ":p a owl:DatatypeProperty .",
    namedUse("p", "g"),
    ":yy a owl:DatatypeProperty .",
  ];
  for (const extra of [[], [":h rdfs:subPropertyOf :h ."]])
    for (const body of orders(declarations, [...rows, ...extra]))
      for (const stream of [false, true])
        await expect(read(body, stream)).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
          properties: ["urn:roles:m"],
        });
});

test("independently inferred claims settle with direct claims on a shared filler", async () => {
  const rows = [
    ":r a owl:DatatypeProperty .",
    ":m a owl:FunctionalProperty .",
    namedUse("k", "i"),
    namedUse("k", "s"),
    namedUse("r", "u"),
    namedUse("m", "s"),
    namedUse("m", "u"),
  ];
  const swapped = rows.with(3, rows[5]).with(5, rows[3]);
  for (const order of [rows, swapped])
    for (const body of orders(declarations, order))
      for (const stream of [false, true])
        await expect(read(body, stream)).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
          properties: ["urn:roles:m"],
        });
});

test("a range owner needs an independent role before it can promote other uses", async () => {
  const rows = [
    namedUse("t", "u"),
    namedUse("r", "j"),
    namedUse("k", "s"),
    namedUse("r", "s"),
    namedUse("k", "j"),
    ":r rdfs:range :i .",
    ":k rdfs:domain :u .",
    ":t rdfs:range :j; rdfs:domain :s .",
  ];
  const swapped = rows.with(1, rows[4]).with(4, rows[1]);
  await expectModel(
    [rows, swapped].flatMap((order) => orders(declarations, order)),
    {
      OWLObjectPropertyRangeAxiom: 2,
      OWLDataPropertyDomainAxiom: 1,
      OWLObjectPropertyDomainAxiom: 1,
      OWLObjectPropertyAssertionAxiom: 10,
    },
  );
});

test("equal annotation domain and range IRIs cannot supply a logical property category", async () => {
  await expectModel(
    orders(declarations, [
      ...competing,
      ":k a owl:AnnotationProperty; rdfs:domain :s; rdfs:range :s .",
    ]),
    {
      OWLAnnotationPropertyRangeAxiom: 1,
      OWLAnnotationPropertyDomainAxiom: 1,
      OWLObjectPropertyAssertionAxiom: 4,
    },
  );
});

test("a live domain hold survives restoration of an unsupported equivalence", async () => {
  const rows = [
    ":k a owl:FunctionalProperty .",
    ...competing,
    ":k rdfs:domain :j .",
    ":s owl:equivalentClass :j .",
    namedUse("k", "s"),
  ];
  for (const extra of [[], [":j a owl:Class ."]])
    await expectModel(orders(declarations, [...rows, ...extra]), {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLObjectPropertyDomainAxiom: 1,
      OWLEquivalentClassesAxiom: 1,
      OWLObjectPropertyAssertionAxiom: 6,
    });
});

test("a disputed range cannot overturn the independently grounded domain", async () => {
  const inputs = orders(`${range} ${domain} ${equivalence}`, competing);
  await expectModel(inputs, {
    OWLFunctionalObjectPropertyAxiom: 1,
    OWLFunctionalDataPropertyAxiom: 0,
    OWLObjectPropertyRangeAxiom: 1,
    OWLEquivalentClassesAxiom: 1,
    OWLDatatypeDefinitionAxiom: 0,
    OWLObjectPropertyAssertionAxiom: 15,
  });
});

test("grounded data evidence survives a shared cyclic range", async () => {
  const inputs = orders(
    `${range} ${dataRange}
    :a owl:equivalentClass :m . :m owl:equivalentClass :b . :b owl:equivalentClass :a .`,
    competing,
  );
  await expectModel(inputs, {
    OWLFunctionalDataPropertyAxiom: 1,
    OWLFunctionalObjectPropertyAxiom: 0,
    OWLDataPropertyRangeAxiom: 2,
    OWLDatatypeDefinitionAxiom: 3,
    OWLEquivalentClassesAxiom: 0,
  });
});

test("weaker inferred fillers cannot break a tie between direct roles", async () => {
  const inputs = orders(
    `${declarations} :k a owl:FunctionalProperty .
    ${competing.join("\n")} :i owl:equivalentClass :u . :j owl:equivalentClass :v .`,
    [
      ":u1 owl:onProperty :k; owl:someValuesFrom :u .",
      ":v1 owl:onProperty :k; owl:someValuesFrom :v .",
    ],
  );
  for (const body of inputs)
    await expect(read(body, false)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
});

test("a typed anonymous range resolves both the domain and range uses", async () => {
  const inputs = orders(`${declarations} ${competing.join("\n")}`, [
    ":k rdfs:domain :b .",
    ":k rdfs:range [owl:complementOf :i] .",
  ]);
  await expectModel(inputs, {
    OWLObjectPropertyDomainAxiom: 1,
    OWLObjectPropertyRangeAxiom: 1,
  });
});

test("the common domain of competing choices also supports an equivalent range", async () => {
  await expectModel(
    orders(`${range} ${domain} ${other} ${equivalence}`, competing),
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLObjectPropertyRangeAxiom: 1,
      OWLEquivalentClassesAxiom: 1,
    },
  );
});

test("a connected domain still supplies independent opposing evidence", async () => {
  for (const body of orders(
    `${header} ${equivalence} ${other}
     :u owl:onProperty :p; owl:someValuesFrom :a .`,
    [
      ":k rdfs:subPropertyOf :h; rdfs:domain :b .",
      ":z owl:onProperty :h; owl:someValuesFrom xsd:string .",
    ],
  )) {
    await expect(read(body, false)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
  }
});

test("a separate domain source is independent of the property component", async () => {
  for (const body of orders(
    `${header} ${other} :q rdfs:subPropertyOf :h .
    :z owl:onProperty :h; owl:someValuesFrom xsd:string .`,
    [
      ":k rdfs:domain :b .",
      ":w owl:onProperty :k; owl:someValuesFrom xsd:string .",
    ],
  )) {
    await expect(read(body, false)).rejects.toMatchObject({
      reason: "RDF_INCOMPATIBLE_PROPERTY_ROLES",
    });
  }
});

const mixedHeader = `${declarations} :p a owl:DatatypeProperty . :r a owl:ObjectProperty . :q a owl:FunctionalProperty .`;
const single = ":s owl:onProperty :p; owl:someValuesFrom :b .";
const mixed = ":g owl:onProperty :p,:r,:q; owl:someValuesFrom :b .";

test("a mixed group can still read a filler established by a singleton", async () => {
  await expectModel(orders(mixedHeader, [single, mixed]), {
    OWLFunctionalDataPropertyAxiom: 1,
    OWLFunctionalObjectPropertyAxiom: 0,
  });
});

test("competing shared groups cannot choose a functional category by arriving first", async () => {
  const inputs = orders(
    `${mixedHeader} ${single}
   :u owl:onProperty :r,:k; owl:someValuesFrom :c .`,
    [mixed, ":t owl:onProperty :k,:q; owl:someValuesFrom :c ."],
  );
  for (const body of inputs) {
    await expect(read(body, false)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
  }
});

test("a common domain reaches consumers skipped during initial propagation", async () => {
  const inputs = orders(
    `${header} :z owl:onProperty :h; owl:someValuesFrom xsd:string .
    :h rdfs:subPropertyOf :k . :k rdfs:domain :b; rdfs:range :a .`,
    [other, equivalence],
  );
  await expectModel(inputs, {
    OWLFunctionalObjectPropertyAxiom: 1,
    OWLFunctionalDataPropertyAxiom: 0,
    OWLSubDataPropertyOfAxiom: 1,
  });
});

test("an inherited role can type a filler even when that filler cannot vote", async () => {
  await expectModel(
    orders(
      `${declarations} ${competing.join("\n")} :k rdfs:subPropertyOf :h .
      :z owl:onProperty :h; owl:someValuesFrom xsd:string .`,
      [
        ":u owl:onProperty :k; owl:someValuesFrom :b .",
        ":b owl:equivalentClass :c .",
      ],
    ),
    {
      OWLSubDataPropertyOfAxiom: 1,
      OWLDatatypeDefinitionAxiom: 1,
      OWLEquivalentClassesAxiom: 0,
    },
  );
});

test("a component cannot settle its own range through an equivalent property's domain", async () => {
  const inputs = [":h", ":k"].flatMap((owner) =>
    orders(
      `${declarations} ${other} ${equivalence}
    ${domain.replace(":h rdfs:domain", owner + " rdfs:domain")}
    :k owl:equivalentProperty :h; rdfs:range :a .`,
      competing,
    ),
  );
  for (const body of inputs) {
    const o = await read(body, false);
    expect(o.getAxiomsByType("OWLDataPropertyRangeAxiom").size).toBe(1);
    expect(o.getAxiomsByType("OWLDataPropertyDomainAxiom").size).toBe(1);
  }
});

test("an unresolved direct choice cannot inherit a weaker grouped vote", async () => {
  const inputs = orders(
    `${mixedHeader} ${single} ${mixed}`,
    competing.map((x) => x.replace(":k", ":q")),
  );
  for (const body of inputs)
    await expect(read(body, false)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
});

const tiedQ = competing.map((row) =>
  row.replace(":sk", ":sq").replace(":k", ":q"),
);
const tiedPair = `${declarations} ${competing.join("\n")} ${tiedQ.join("\n")}
  :q rdfs:subPropertyOf :h . :sh owl:onProperty :h; owl:someValuesFrom :j .`;
const useB = ":qb owl:onProperty :q; owl:someValuesFrom :b .";

test("opposing inherited property roles cannot choose the same unknown filler", async () => {
  await expectModel(
    orders(
      `${tiedPair}
    :k rdfs:subPropertyOf :l . :sl owl:onProperty :l; owl:someValuesFrom :i .
    :b owl:equivalentClass :c .`,
      [useB, ":kb owl:onProperty :k; owl:someValuesFrom :b ."],
    ),
    {
      OWLEquivalentClassesAxiom: 1,
      OWLDatatypeDefinitionAxiom: 0,
      OWLSubObjectPropertyOfAxiom: 1,
      OWLSubDataPropertyOfAxiom: 1,
    },
  );
});

test("opposing downstream fillers cannot choose the first awakened consumer", async () => {
  const inputs = orders(
    `${tiedPair}
    :k rdfs:range owl:Thing . :v a owl:FunctionalProperty .
    :vb owl:onProperty :v; owl:someValuesFrom :b .
    :vc owl:onProperty :v; owl:someValuesFrom :c .`,
    [useB, ":kc owl:onProperty :k; owl:someValuesFrom :c ."],
  );
  for (const body of inputs)
    await expect(read(body, false)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
});

test("a deferred group cannot override the independently supported property votes", async () => {
  const first = ":s owl:onProperty :p,:q; owl:someValuesFrom :b .";
  const later = ":u owl:onProperty :q,:k; owl:someValuesFrom :a .";
  const fixed =
    ":t owl:onProperty :q; owl:someValuesFrom :b,:i . :v owl:onProperty :r,:k; owl:someValuesFrom :i .";
  await expectModel(orders(`${mixedHeader} ${fixed}`, [first, later]), {
    OWLFunctionalDataPropertyAxiom: 1,
    OWLFunctionalObjectPropertyAxiom: 0,
  });
});

test("a group without a current vote cannot bypass a stronger singleton tie", async () => {
  for (const body of orders(
    `${mixedHeader} ${tiedQ.join("\n")}
      :s owl:onProperty :p,:k; owl:someValuesFrom :b .`,
    [
      ":t owl:onProperty :k; owl:someValuesFrom :b,:i .",
      ":u owl:onProperty :q,:k; owl:someValuesFrom :a .",
    ],
  ))
    await expect(read(body, false)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
});

test("a grouped proof from a peer can still type an unknown filler", async () => {
  await expectModel(
    orders(
      `${declarations} ${tiedQ.join("\n")}
    :q a owl:FunctionalProperty; rdfs:subPropertyOf :h . :b owl:equivalentClass :c .`,
      [
        ":t owl:onProperty :h; owl:someValuesFrom :j,xsd:string .",
        ":u owl:onProperty :q; owl:someValuesFrom :b,:j .",
      ],
    ),
    {
      OWLFunctionalDataPropertyAxiom: 1,
      OWLSubDataPropertyOfAxiom: 1,
      OWLDatatypeDefinitionAxiom: 1,
    },
  );
});

test("blocked replay respects the independent role of the connected property", async () => {
  await expectModel(
    orders(
      `${header} ${declarations} ${domain}
    :q rdfs:subPropertyOf :h .`,
      tiedQ,
    ),
    {
      OWLFunctionalDataPropertyAxiom: 1,
      OWLSubDataPropertyOfAxiom: 1,
    },
  );
});

test("a linked property's independent range can resolve the full component", async () => {
  const tiedH = competing.map((row) =>
    row.replace(":sk", ":sh").replace(":k", ":h"),
  );
  await expectModel(
    orders(
      `${declarations} ${competing.join("\n")} ${tiedH.join("\n")}
    :k rdfs:subPropertyOf :h; rdfs:domain :d; rdfs:range :d .
    :h rdfs:range owl:Thing . :q a owl:FunctionalProperty .`,
      [useB, ":kb owl:onProperty :k; owl:someValuesFrom :b ."],
    ),
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLSubObjectPropertyOfAxiom: 1,
      OWLObjectPropertyDomainAxiom: 1,
      OWLObjectPropertyRangeAxiom: 2,
    },
  );
});

test("a shared unknown filler cannot turn the first singleton into a second direct vote", async () => {
  await expectModel(
    orders(
      `${declarations} :q a owl:FunctionalProperty; rdfs:range xsd:string .`,
      [
        ":qi owl:onProperty :q; owl:someValuesFrom :i .",
        useB,
        ":hj owl:onProperty :h; owl:someValuesFrom :j .",
        ":hb owl:onProperty :h; owl:someValuesFrom :b .",
      ],
    ),
    { OWLFunctionalObjectPropertyAxiom: 1, OWLFunctionalDataPropertyAxiom: 0 },
  );
});

test("an incomplete group vote cannot override independent opposing properties", async () => {
  for (const body of orders(
    `${declarations} :v a owl:FunctionalProperty .
    :kk owl:onProperty :k; owl:someValuesFrom :j,xsd:string .
    :qk owl:onProperty :q,:k; owl:someValuesFrom :b .
    :vb owl:onProperty :v; owl:someValuesFrom :b .`,
    [
      ":q1 owl:onProperty :q; owl:someValuesFrom :i .",
      ":k1 owl:onProperty :k; owl:someValuesFrom :j .",
    ],
  ))
    await expect(read(body, false)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
});

const inheritedHeader = `${declarations} ${tiedQ.join("\n")}
   :q a owl:FunctionalProperty; rdfs:subPropertyOf :h .
   :b owl:equivalentClass :c .
   :t owl:onProperty :h; owl:someValuesFrom :j,xsd:string .`;
test("opposing forward claims use a single projection", async () => {
  await expectModel(
    orders(inheritedHeader, [
      ":u owl:onProperty :q; owl:someValuesFrom :b,:j .",
      ":w owl:onProperty :k; owl:someValuesFrom :b,:i .",
    ]),
    {
      OWLFunctionalDataPropertyAxiom: 1,
      OWLEquivalentClassesAxiom: 1,
      OWLDatatypeDefinitionAxiom: 0,
    },
  );
});

test("blocked fallback cannot overturn a settled range", async () => {
  await expectModel(
    orders(
      `${declarations} ${tiedQ.join("\n")}
    :q rdfs:range owl:Thing . :p a owl:DatatypeProperty .`,
      [useB, single],
    ),
    { OWLObjectPropertyRangeAxiom: 1, OWLDataPropertyRangeAxiom: 0 },
  );
});

test("a reverse-ineligible claim cannot veto the established forward role", async () => {
  await expectModel(
    orders(inheritedHeader, [
      ":u owl:onProperty :q,:h; owl:someValuesFrom :b .",
      ":w owl:onProperty :q; owl:someValuesFrom :i,owl:Thing .",
    ]),
    {
      OWLFunctionalDataPropertyAxiom: 1,
      OWLDatatypeDefinitionAxiom: 1,
      OWLEquivalentClassesAxiom: 0,
    },
  );
});

test("a connected range cannot be evidence against its own source", async () => {
  await expectModel(
    orders(
      `${declarations} :q rdfs:subPropertyOf :h .
   :z owl:onProperty :q; owl:someValuesFrom xsd:string .`,
      [
        ":h rdfs:domain :b; rdfs:range :a .",
        useB,
        ":a owl:equivalentClass :c . :b owl:equivalentClass :c .",
      ],
    ),
    {
      OWLSubDataPropertyOfAxiom: 1,
      OWLDataPropertyRangeAxiom: 1,
      OWLDataPropertyDomainAxiom: 1,
    },
  );
});

test("unresolved properties do not materialize the product of property and filler counts", async () => {
  const lookups = jest.spyOn(RoleProofIndex.prototype, "has");
  const measure = async (width) => {
    const keys = Array.from({ length: width }, (_, i) => i);
    const rows = keys.map(
      (i) => `:p${i} owl:onProperty :q${i}; owl:someValuesFrom :i .
    :r${i} owl:onProperty :q${i}; owl:someValuesFrom :j .
    :d${i} a rdfs:Datatype .`,
    );
    const body = `${declarations} ${rows.join("\n")}
    :g owl:onProperty ${keys.map((i) => ":q" + i).join(",")}; owl:someValuesFrom ${keys.map((i) => ":d" + i).join(",")} .`;
    lookups.mockClear();
    const o = await read(body, false);
    expect(o.getAxiomsByType("OWLObjectPropertyAssertionAxiom").size).toBe(
      width * 6,
    );
    return lookups.mock.calls.length;
  };
  try {
    const small = await measure(8);
    expect(small).toBeGreaterThan(8);
    expect(await measure(32)).toBeLessThan(5 * small);
  } finally {
    lookups.mockRestore();
  }
});

test("direct singleton evidence is applied before an inherited filler", async () => {
  await expectModel(
    orders(`${mixedHeader} ${single}`, [
      useB,
      ":qi owl:onProperty :q; owl:someValuesFrom :i .",
    ]),
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLFunctionalDataPropertyAxiom: 0,
    },
  );
});

test("a later singleton tie withdraws earlier grouped property choices", async () => {
  const inputs = orders(
    `${mixedHeader} ${useB}
    :qc owl:onProperty :q; owl:someValuesFrom :c .`,
    [
      ":u owl:onProperty :p; owl:someValuesFrom :b,:j .",
      ":v owl:onProperty :r; owl:someValuesFrom :c,:i .",
      ":w owl:onProperty :q; owl:someValuesFrom :j,xsd:string .",
    ],
  );
  for (const body of inputs) {
    await expect(read(body, false)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
    const declared = await read(body + "\n:q a owl:DatatypeProperty .", true);
    expect(
      declared.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size,
    ).toBe(1);
  }
});

test("the full group's conflicting declarations prevent forward typing", async () => {
  await expectModel(
    orders(inheritedHeader, [
      ":p a owl:DatatypeProperty . :r a owl:ObjectProperty .",
      ":u owl:onProperty :q,:p,:r; owl:someValuesFrom :b .",
    ]),
    {
      OWLEquivalentClassesAxiom: 1,
      OWLDatatypeDefinitionAxiom: 0,
      OWLFunctionalDataPropertyAxiom: 1,
    },
  );
});

test("a property with both declarations cannot veto an independent forward assignment", async () => {
  await expectModel(
    orders(
      `${inheritedHeader} :p a owl:ObjectProperty,owl:DatatypeProperty .`,
      [
        ":u owl:onProperty :q; owl:someValuesFrom :b,:j .",
        ":w owl:onProperty :p; owl:someValuesFrom :b,:i .",
      ],
    ),
    {
      OWLDatatypeDefinitionAxiom: 1,
      OWLEquivalentClassesAxiom: 0,
      OWLFunctionalDataPropertyAxiom: 1,
    },
  );
});

test("opposite groups preserve all assertions without guessing a shared filler role", async () => {
  await expectModel(
    orders(declarations, [
      ":s owl:onProperty :p; owl:someValuesFrom :i,:b .",
      ":t owl:onProperty :q; owl:someValuesFrom :j,:b .",
    ]),
    { OWLObjectPropertyAssertionAxiom: 6 },
  );
});

test("independently opposed singleton owners leave a downstream property ambiguous", async () => {
  const body = `${declarations} :p a owl:DatatypeProperty . :l a owl:FunctionalProperty .
     :pa owl:onProperty :p; owl:someValuesFrom :a .
     :qa owl:onProperty :q; owl:someValuesFrom :a .
     :kc owl:onProperty :k; owl:someValuesFrom :c .
     :qc owl:onProperty :q; owl:someValuesFrom :c .
     :lc owl:onProperty :l; owl:someValuesFrom :c .`;
  for (const input of orders(body, [
    ":ki owl:onProperty :k; owl:someValuesFrom :i .",
    ":qj owl:onProperty :q; owl:someValuesFrom :j .",
  ]))
    for (const stream of [false, true])
      await expect(read(input, stream)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      });
});

test("a surviving same-role filler keeps the independently supported domain", async () => {
  await expectModel(
    orders(`${declarations} :p a owl:DatatypeProperty .`, [
      ":q rdfs:domain :b .",
      ":s owl:onProperty :p,:q; owl:someValuesFrom :a,:b .",
    ]),
    { OWLDataPropertyDomainAxiom: 1, OWLObjectPropertyAssertionAxiom: 4 },
  );
});

test("an eligible ordinary claim participates before a weaker forward assignment", async () => {
  await expectModel(
    orders(`${declarations} :l a owl:FunctionalProperty .`, [
      ":s owl:onProperty :q; owl:someValuesFrom :j,xsd:string .",
      ":t owl:onProperty :q; owl:someValuesFrom :b,:j .",
      ":u owl:onProperty :k; owl:someValuesFrom :i .",
      ":v owl:onProperty :k,:l; owl:someValuesFrom :b .",
    ]),
    { OWLFunctionalObjectPropertyAxiom: 1, OWLFunctionalDataPropertyAxiom: 0 },
  );
});

test.each([1, 2])(
  "duplicate grouped supports retain the data domain (%i)",
  async (count) => {
    const body = `${declarations} :q a owl:DatatypeProperty . :k a owl:FunctionalProperty; rdfs:domain :a .`;
    await expectModel(
      orders(
        body,
        Array.from(
          { length: count },
          (_, i) => `:s${i} owl:onProperty :k,:q; owl:someValuesFrom :a,:i .`,
        ),
      ),
      {
        OWLDataPropertyDomainAxiom: 1,
        OWLFunctionalDataPropertyAxiom: 1,
      },
    );
  },
);

test("a dual property can use a typed filler without exporting its role", async () => {
  const rows = [
    ["pj", "p", "xsd:string"],
    ["pb", "p", ":b"],
    ["qi", "q", "owl:Thing"],
    ["qb", "q", ":b"],
  ].map(
    ([s, p, f]) =>
      `:${s} rdfs:subClassOf [ a owl:Restriction; owl:onProperty :${p}; owl:someValuesFrom ${f} ] .`,
  );
  let first;
  for (const body of orders(
    ":p a owl:DatatypeProperty,owl:ObjectProperty .",
    rows,
  )) {
    for (const stream of [false, true]) {
      const o = await read(body, stream);
      const kinds = [...o.getAxiomsByType("OWLSubClassOfAxiom")]
        .map((a) => [a.subClass.iri.value, a.superClass.kind])
        .sort();
      expect(kinds).toEqual([
        ["urn:roles:pb", "OWLObjectSomeValuesFrom"],
        ["urn:roles:pj", "OWLDataSomeValuesFrom"],
        ["urn:roles:qb", "OWLObjectSomeValuesFrom"],
        ["urn:roles:qi", "OWLObjectSomeValuesFrom"],
      ]);
      const keys = [...o.getAxioms()].map((a) => a.structuralKey()).sort();
      first ??= keys;
      expect(keys).toEqual(first);
    }
  }
});

test.each([
  [":u owl:onProperty :l; owl:someValuesFrom :c .", 0],
  [
    ":X rdfs:subClassOf [ a owl:Restriction; owl:onProperty :l; owl:someValuesFrom :c ] .",
    1,
  ],
])(
  "newly grounded specific uses precede grouped votes (%s)",
  async (use, subclasses) => {
    await expectModel(
      orders(
        `${declarations} :p a owl:DatatypeProperty . :q a owl:ObjectProperty . :l a owl:FunctionalProperty .`,
        [
          ":s owl:onProperty :p; owl:someValuesFrom :b,:c .",
          ":t owl:onProperty :q,:l; owl:someValuesFrom :a .",
          use,
        ],
      ),
      {
        OWLFunctionalDataPropertyAxiom: 1,
        OWLFunctionalObjectPropertyAxiom: 0,
        OWLSubClassOfAxiom: subclasses,
      },
    );
  },
);

test.each([
  [
    ":p rdfs:range :y .",
    "OWLDataPropertyRangeAxiom",
    "OWLFunctionalDataPropertyAxiom",
  ],
  [
    ":p rdfs:domain :y .",
    "OWLDataPropertyDomainAxiom",
    "OWLFunctionalObjectPropertyAxiom",
  ],
  [
    ":x owl:equivalentClass :y .",
    "OWLDatatypeDefinitionAxiom",
    "OWLFunctionalDataPropertyAxiom",
  ],
])(
  "grouped uses retain independent support through %s",
  async (link, axiom, role) => {
    await expectModel(
      orders(`${declarations} :r a owl:FunctionalProperty .`, [
        ":s owl:onProperty :p; owl:someValuesFrom xsd:string,:x .",
        link,
        ":t owl:onProperty :r; owl:someValuesFrom :y,:z .",
      ]),
      { [axiom]: 1, [role]: 1, OWLObjectPropertyAssertionAxiom: 6 },
    );
  },
);

test("a dual superproperty leaves its subproperty's own object proof intact", async () => {
  await expectModel(
    orders(`${declarations} :p a owl:DatatypeProperty,owl:ObjectProperty .`, [
      ":q rdfs:subPropertyOf :p .",
      ":s owl:onProperty :p,:q; owl:someValuesFrom owl:Thing .",
    ]),
    {
      OWLSubObjectPropertyOfAxiom: 1,
      OWLSubDataPropertyOfAxiom: 0,
      OWLObjectPropertyAssertionAxiom: 3,
    },
  );
});

test.each([
  ":s owl:onProperty :q; owl:someValuesFrom :b .",
  ":S rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .",
])(
  "specific uses of a newly typed filler settle before reverse votes (%s)",
  async (use) => {
    await expectModel(
      orders(`${declarations} :q a owl:FunctionalProperty .`, [
        ":p rdfs:domain :a .",
        ":g owl:onProperty :p; owl:someValuesFrom xsd:string,:b .",
        ":h owl:onProperty :p,:q; owl:someValuesFrom :a .",
        use,
      ]),
      {
        OWLDataPropertyDomainAxiom: 1,
        OWLFunctionalDataPropertyAxiom: 1,
        OWLFunctionalObjectPropertyAxiom: 0,
      },
    );
  },
);

test("an unused dual superproperty cannot supply a component transfer", async () => {
  await expectModel(
    orders(
      `${declarations} :h a owl:DatatypeProperty,owl:ObjectProperty .
      :g owl:onProperty :q; owl:someValuesFrom :a,xsd:string .
      :s owl:onProperty :l; owl:someValuesFrom :a .`,
      [":q rdfs:subPropertyOf :l .", ":l rdfs:subPropertyOf :h ."],
    ),
    { OWLSubDataPropertyOfAxiom: 2, OWLObjectPropertyAssertionAxiom: 5 },
  );
});

test("a property's own domain does not cancel its specific data uses", async () => {
  await expectModel(
    orders(`${declarations} :q a owl:FunctionalProperty .`, [
      ":q rdfs:domain :a .",
      ":g owl:onProperty :q; owl:someValuesFrom :a,:b,xsd:string .",
      ":u owl:onProperty :q; owl:someValuesFrom :b .",
      ":s owl:onProperty :q; owl:someValuesFrom :a .",
    ]),
    {
      OWLDataPropertyDomainAxiom: 1,
      OWLFunctionalDataPropertyAxiom: 1,
      OWLObjectPropertyAssertionAxiom: 8,
    },
  );
});

test("a withdrawn equivalence leaves the independently supported filler available", async () => {
  await expectModel(
    orders(`${declarations} :q a owl:DatatypeProperty . :c a owl:Class .`, [
      ":g owl:onProperty :q; owl:someValuesFrom :a,:b .",
      ":a owl:equivalentClass :c .",
      ":c owl:equivalentClass :b .",
    ]),
    {
      OWLDatatypeDefinitionAxiom: 2,
      OWLEquivalentClassesAxiom: 0,
      OWLObjectPropertyAssertionAxiom: 3,
    },
  );
});

test.each([
  [
    "deferred domain consumers keep their category across swaps",
    [
      ":p a owl:FunctionalProperty .",
      ":q rdfs:domain :b .",
      ":q rdfs:range :a .",
      ":g3 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g4 owl:onProperty :q; owl:someValuesFrom xsd:string .",
      ":g5 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g6 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g7 owl:onProperty :q; owl:someValuesFrom :b .",
      ":c owl:equivalentClass :b .",
    ],
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLDataPropertyDomainAxiom: 1,
      OWLDataPropertyRangeAxiom: 1,
    },
  ],
  [
    "a competing filler invalidates an earlier premise",
    [
      ":p rdfs:domain :a .",
      ":s rdfs:domain :b .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g5 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g6 owl:onProperty :s; owl:someValuesFrom :a .",
      ":g7 owl:onProperty :s; owl:someValuesFrom :b .",
    ],
    { OWLDataPropertyDomainAxiom: 2 },
  ],
  [
    "holds cannot hide an equal opposing claim",
    [
      ":p rdfs:domain :a .",
      ":g1 owl:onProperty :q; owl:someValuesFrom :a,:b,xsd:string .",
      ":g2 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :s; owl:someValuesFrom :a .",
      ":a owl:equivalentClass :b .",
      ":g6 owl:onProperty :r; owl:someValuesFrom :a,owl:Thing .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLEquivalentClassesAxiom: 1 },
  ],
  [
    "an independent declared supplier can still support the held term",
    [
      ":p rdfs:domain :a .",
      ":g1 owl:onProperty :q; owl:someValuesFrom :a,:b,xsd:string .",
      ":g2 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :s; owl:someValuesFrom :a .",
      ":s a owl:DatatypeProperty .",
      ":q a owl:FunctionalProperty .",
      ":r a owl:DatatypeProperty .",
      ":g8 owl:onProperty :r; owl:someValuesFrom :a,:b .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLFunctionalDataPropertyAxiom: 1 },
  ],
  [
    "refresh cannot use an installed selection without live support",
    [
      ":p a owl:FunctionalProperty .",
      ":q rdfs:domain :b .",
      ":q rdfs:range :a .",
      ":g3 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g4 owl:onProperty :q; owl:someValuesFrom xsd:string .",
      ":g5 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g6 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g7 owl:onProperty :q; owl:someValuesFrom :b .",
    ],
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLDataPropertyDomainAxiom: 1,
      OWLDataPropertyRangeAxiom: 1,
    },
  ],
  [
    "independent Boolean support settles ahead of a component transfer",
    [
      ":g0 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":p rdfs:subPropertyOf :r .",
      ":g2 owl:onProperty :r; owl:someValuesFrom :a .",
      ":g3 owl:onProperty :u; owl:someValuesFrom :a .",
      ":u a owl:FunctionalProperty .",
      ":g5 owl:onProperty :u; owl:someValuesFrom :c .",
      ":g6 owl:onProperty :k; owl:someValuesFrom :n,:f .",
      ":p rdfs:domain [ owl:unionOf (:m :n) ] .",
      ":n a owl:Class .",
      ":h a owl:ObjectProperty . :X rdfs:subClassOf [ owl:onProperty :h; owl:someValuesFrom [ owl:unionOf (:c :d) ] ] .",
    ],
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLDataPropertyDomainAxiom: 1,
      OWLSubDataPropertyOfAxiom: 1,
    },
  ],
  [
    "a dormant use cannot repeatedly withdraw an independently supported output",
    dormant,
    { OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "a refresh cannot replace all filler premises with sibling dependencies",
    [
      ":s a owl:DatatypeProperty .",
      ":p rdfs:subPropertyOf :q .",
      ":p rdfs:domain :b .",
      ":g3 owl:onProperty :k; owl:someValuesFrom xsd:string,:b .",
      ":g4 owl:onProperty :s; owl:someValuesFrom :b .",
      ":g5 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g6 owl:onProperty :q; owl:someValuesFrom :b .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLSubDataPropertyOfAxiom: 1 },
  ],
  [
    "shared disputes include dormant sibling consumers",
    [
      ":p rdfs:domain :a .",
      ":s rdfs:domain :b .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g5 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g6 owl:onProperty :s; owl:someValuesFrom :a .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLObjectPropertyDomainAxiom: 1 },
  ],
  [
    "the independently supported functional property remains data after swaps",
    [
      ":p rdfs:domain :a .",
      ":s rdfs:domain :b .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g5 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g6 owl:onProperty :s; owl:someValuesFrom :a .",
      ":p a owl:FunctionalProperty .",
    ],
    {
      OWLFunctionalDataPropertyAxiom: 1,
      OWLDataPropertyDomainAxiom: 1,
      OWLObjectPropertyDomainAxiom: 1,
    },
  ],
  [
    "later agreeing support reaches all repeated uses",
    [
      ":p a owl:FunctionalProperty .",
      ":s rdfs:domain :b .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g3 owl:onProperty :s; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g5 owl:onProperty :s; owl:someValuesFrom :b .",
      ":g6 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g7 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g8 owl:onProperty :s; owl:someValuesFrom :a,:z .",
      ":g9 owl:onProperty :p; owl:someValuesFrom :a .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLFunctionalDataPropertyAxiom: 1 },
  ],
  [
    "grouping a Boolean operand cannot reclassify its sibling consumer",
    [
      ":g0 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":p rdfs:subPropertyOf :r .",
      ":g2 owl:onProperty :r; owl:someValuesFrom :a .",
      ":g3 owl:onProperty :u; owl:someValuesFrom :a .",
      ":u a owl:FunctionalProperty .",
      ":g5 owl:onProperty :u; owl:someValuesFrom :c .",
      ":g6 owl:onProperty :k; owl:someValuesFrom :n,:f .",
      ":p rdfs:domain [ owl:unionOf (:c :n) ] .",
      ":n a owl:Class .",
    ],
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLFunctionalDataPropertyAxiom: 0,
      OWLDataPropertyDomainAxiom: 1,
    },
  ],
  [
    "a dormant singleton leaves an independent forward output intact",
    [
      ":g0 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":q rdfs:domain :b .",
      ":g2 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :r; owl:someValuesFrom :b,:y .",
      ":r a owl:DatatypeProperty .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLObjectPropertyAssertionAxiom: 8 },
  ],
  [
    "sibling alternatives are evaluated before publishing their shared filler",
    [
      ":p a owl:FunctionalProperty .",
      ":s rdfs:domain :b .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g3 owl:onProperty :s; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g5 owl:onProperty :s; owl:someValuesFrom :b .",
      ":g6 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g7 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g8 owl:onProperty :s; owl:someValuesFrom :b,:z .",
    ],
    { OWLFunctionalDataPropertyAxiom: 1, OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "shared filler withdrawals are independent of property order",
    [
      ":q rdfs:domain :b .",
      ":g1 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a .",
    ],
    { OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "a disputed filler cannot transmit a property role to a different consumer",
    [
      ":q rdfs:domain :b .",
      ":g1 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :b .",
      ":p rdfs:subPropertyOf :q .",
      ":s a owl:FunctionalProperty .",
      ":g6 owl:onProperty :s; owl:someValuesFrom :b,:y .",
    ],
    {
      OWLDataPropertyDomainAxiom: 1,
      OWLSubDataPropertyOfAxiom: 1,
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLFunctionalDataPropertyAxiom: 0,
    },
  ],
  [
    "a domain from a different group can support both class equivalences",
    [
      ":q rdfs:domain :b .",
      ":g1 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :b .",
      ":p rdfs:subPropertyOf :q .",
      ":g5 owl:onProperty :p; owl:someValuesFrom :c .",
      ":g6 owl:onProperty :r; owl:someValuesFrom :n,xsd:string .",
      ":r rdfs:domain :m .",
      ":m owl:equivalentClass :b .",
      ":b owl:equivalentClass :z .",
    ],
    {
      OWLDataPropertyDomainAxiom: 2,
      OWLEquivalentClassesAxiom: 2,
      OWLSubDataPropertyOfAxiom: 1,
    },
  ],
  [
    "an annotation domain is not a class supplier",
    [
      ":q rdfs:domain :b .",
      ":g1 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g4 owl:onProperty :q; owl:someValuesFrom :c .",
      ":n a owl:AnnotationProperty .",
      ":n rdfs:domain :b .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLAnnotationPropertyDomainAxiom: 1 },
  ],
  [
    "a union domain reaches its members before repeated uses",
    [
      ":q rdfs:domain [ owl:unionOf (:b :m) ] .",
      ":g1 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g4 owl:onProperty :q; owl:someValuesFrom :c .",
    ],
    { OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "an intersection domain reaches its members before repeated uses",
    [
      ":q rdfs:domain [ owl:intersectionOf (:b :m) ] .",
      ":g1 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g4 owl:onProperty :q; owl:someValuesFrom :c .",
    ],
    { OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "the members of a Boolean domain can resolve a functional property",
    [
      ":g0 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":p rdfs:subPropertyOf :r .",
      ":g2 owl:onProperty :r; owl:someValuesFrom :a .",
      ":g3 owl:onProperty :u; owl:someValuesFrom :a .",
      ":u a owl:FunctionalProperty .",
      ":g5 owl:onProperty :u; owl:someValuesFrom :c .",
      ":p rdfs:domain [ owl:unionOf (:c :n) ] .",
    ],
    { OWLFunctionalObjectPropertyAxiom: 1, OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "an unrelated group cannot suppress a Boolean domain consumer",
    [
      ":g0 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":p rdfs:subPropertyOf :r .",
      ":g2 owl:onProperty :r; owl:someValuesFrom :a .",
      ":g3 owl:onProperty :u; owl:someValuesFrom :a .",
      ":u a owl:FunctionalProperty .",
      ":g5 owl:onProperty :u; owl:someValuesFrom :c .",
      ":g6 owl:onProperty :k; owl:someValuesFrom :e,:f .",
      ":p rdfs:domain [ owl:unionOf (:c :n) ] .",
    ],
    { OWLFunctionalObjectPropertyAxiom: 1, OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "an independent sibling retains the shared data proof",
    [
      ":p rdfs:domain :a .",
      ":r a owl:DatatypeProperty .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :a .",
      ":g3 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g4 owl:onProperty :r; owl:someValuesFrom :a,:b .",
      ":g5 owl:onProperty :p; owl:someValuesFrom :c,xsd:string .",
      ":q a owl:FunctionalProperty .",
    ],
    { OWLFunctionalDataPropertyAxiom: 1, OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "a grouped selection cannot veto itself through its component's domain",
    [
      ":q rdfs:domain :b .",
      ":g1 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :b .",
      ":p rdfs:subPropertyOf :q .",
      ":g5 owl:onProperty :p; owl:someValuesFrom :c .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLSubDataPropertyOfAxiom: 1 },
  ],
  [
    "one specific use leaves an independent domain grounded",
    [
      ":q rdfs:domain :a .",
      ":p a owl:DatatypeProperty .",
      ":g2 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g3 owl:onProperty :q; owl:someValuesFrom xsd:string .",
      ":g4 owl:onProperty :r; owl:someValuesFrom :a,:b .",
      ":r a owl:FunctionalProperty .",
    ],
    { OWLFunctionalObjectPropertyAxiom: 1, OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "repeated specific uses leave the same independent domain grounded",
    [
      ":q rdfs:domain :a .",
      ":p a owl:DatatypeProperty .",
      ":g2 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :q; owl:someValuesFrom xsd:string .",
      ":g5 owl:onProperty :r; owl:someValuesFrom :a,:b .",
      ":r a owl:FunctionalProperty .",
    ],
    { OWLFunctionalObjectPropertyAxiom: 1, OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "a builtin-grounded group can support an independent data domain",
    [
      ":p a owl:FunctionalProperty .",
      ":p rdfs:domain :a .",
      ":q rdfs:domain :b .",
      ":g3 owl:onProperty :q; owl:someValuesFrom xsd:string .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g5 owl:onProperty :q; owl:someValuesFrom :a .",
      ":g6 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g7 owl:onProperty :p; owl:someValuesFrom :a,xsd:string .",
    ],
    { OWLFunctionalDataPropertyAxiom: 1, OWLDataPropertyDomainAxiom: 2 },
  ],
  [
    "an additional specific use cannot remove a grounded definition",
    [
      ":q a owl:DatatypeProperty .",
      ":c a owl:Class .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :a,:b .",
      ":a owl:equivalentClass :c .",
      ":c owl:equivalentClass :b .",
      ":g5 owl:onProperty :q; owl:someValuesFrom :c .",
    ],
    { OWLDatatypeDefinitionAxiom: 2 },
  ],
  [
    "a domain that depends on a later equivalent term settles consistently",
    [
      ":g0 owl:onProperty :r; owl:someValuesFrom :b,:c .",
      ":g1 owl:onProperty :r; owl:someValuesFrom :a .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :c .",
      ":g3 owl:onProperty :r; owl:someValuesFrom :a,xsd:string .",
      ":q rdfs:domain :a .",
      ":r rdfs:domain :b .",
      ":a owl:equivalentClass :b .",
      ":b owl:equivalentClass :c .",
    ],
    {
      OWLDataPropertyDomainAxiom: 1,
      OWLObjectPropertyDomainAxiom: 1,
      OWLEquivalentClassesAxiom: 2,
    },
  ],
  [
    "a datatype union supplies evidence outside the replay queue",
    [
      ":p a owl:DatatypeProperty .",
      ":S rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom [ owl:unionOf (:a :b) ] ] .",
      ":q a owl:FunctionalProperty .",
      ":g3 owl:onProperty :q; owl:someValuesFrom :a,:z .",
    ],
    { OWLFunctionalDataPropertyAxiom: 1, OWLSubClassOfAxiom: 1 },
  ],
  [
    "a class union supplies evidence outside the replay queue",
    [
      ":p a owl:ObjectProperty .",
      ":S rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom [ owl:unionOf (:a :b) ] ] .",
      ":q a owl:FunctionalProperty .",
      ":g3 owl:onProperty :q; owl:someValuesFrom :a,:z .",
    ],
    { OWLFunctionalObjectPropertyAxiom: 1, OWLSubClassOfAxiom: 1 },
  ],
  [
    "specific range and domain consumers settle without grouped restrictions",
    [
      ":p rdfs:subPropertyOf :q .",
      ":q rdfs:domain :b .",
      ":q rdfs:range :a .",
      ":s a owl:FunctionalProperty .",
      ":g4 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":g5 owl:onProperty :s; owl:someValuesFrom :b .",
      ":g6 owl:onProperty :s; owl:someValuesFrom :a .",
    ],
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLDataPropertyDomainAxiom: 1,
      OWLDataPropertyRangeAxiom: 1,
      OWLSubDataPropertyOfAxiom: 1,
    },
  ],
  [
    "an unrelated group cannot change a range consumer's functional role",
    [
      ":p rdfs:subPropertyOf :q .",
      ":q rdfs:domain :b .",
      ":q rdfs:range :a .",
      ":s a owl:FunctionalProperty .",
      ":g4 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":g5 owl:onProperty :s; owl:someValuesFrom :b .",
      ":g6 owl:onProperty :s; owl:someValuesFrom :a .",
      ":g7 owl:onProperty :k; owl:someValuesFrom :e,:f .",
    ],
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLDataPropertyDomainAxiom: 1,
      OWLDataPropertyRangeAxiom: 1,
      OWLSubDataPropertyOfAxiom: 1,
    },
  ],
  [
    "duplicate uses preserve the mandatory domain and class equivalence",
    [
      ":p rdfs:domain :a .",
      ":a owl:equivalentClass :j .",
      ":g2 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a .",
    ],
    {
      OWLDataPropertyDomainAxiom: 1,
      OWLEquivalentClassesAxiom: 1,
      OWLDatatypeDefinitionAxiom: 0,
    },
  ],
  [
    "an unrelated group preserves the same domain and class equivalence",
    [
      ":p rdfs:domain :a .",
      ":a owl:equivalentClass :j .",
      ":g2 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g5 owl:onProperty :k; owl:someValuesFrom :e,:f .",
    ],
    {
      OWLDataPropertyDomainAxiom: 1,
      OWLEquivalentClassesAxiom: 1,
      OWLDatatypeDefinitionAxiom: 0,
    },
  ],
  [
    "dependent link consumers settle on surviving domain proofs",
    [
      ":g0 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g1 owl:onProperty :r; owl:someValuesFrom :a .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :c .",
      ":g3 owl:onProperty :r; owl:someValuesFrom :b,:c .",
      ":g4 owl:onProperty :r; owl:someValuesFrom :a,xsd:string .",
      ":q rdfs:domain :a .",
      ":r rdfs:domain :b .",
      ":a owl:equivalentClass :b .",
      ":b owl:equivalentClass :c .",
    ],
    {
      OWLDataPropertyDomainAxiom: 1,
      OWLObjectPropertyDomainAxiom: 1,
      OWLEquivalentClassesAxiom: 2,
    },
  ],
  [
    "provisional group evidence cannot justify withdrawing specific uses",
    [
      ":p a owl:FunctionalProperty .",
      ":p rdfs:domain :a .",
      ":g2 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g5 owl:onProperty :q; owl:someValuesFrom :b,xsd:string .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLFunctionalDataPropertyAxiom: 1 },
  ],
  [
    "unconditional XSD evidence survives a competing class declaration",
    [
      ":p a owl:DatatypeProperty .",
      "xsd:string a owl:Class .",
      ":g2 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a,:b .",
    ],
    { OWLObjectPropertyAssertionAxiom: 5 },
  ],
  [
    "independent domains settle before equivalences transfer a provisional role",
    [
      ":q rdfs:domain :a .",
      ":b owl:equivalentClass :a .",
      ":a owl:equivalentClass :c .",
      ":c owl:equivalentClass :a .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a,xsd:string .",
      ":g5 owl:onProperty :p; owl:someValuesFrom :b .",
      ":g6 owl:onProperty :q; owl:someValuesFrom :c,xsd:string .",
      ":q rdfs:domain :b .",
    ],
    {
      OWLDataPropertyDomainAxiom: 2,
      OWLEquivalentClassesAxiom: 2,
      OWLDatatypeDefinitionAxiom: 0,
    },
  ],
  [
    "a range consumer waits for support from its other component",
    [
      ":g0 owl:onProperty :q,:s; owl:someValuesFrom owl:Thing .",
      ":g1 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":q rdfs:range :a .",
      ":r rdfs:subPropertyOf :p .",
      ":g4 owl:onProperty :r; owl:someValuesFrom :a .",
    ],
    { OWLObjectPropertyRangeAxiom: 1, OWLSubDataPropertyOfAxiom: 1 },
  ],
  [
    "linked singleton uses cannot ground one another's conflicting filler",
    [
      ":p rdfs:domain :a .",
      ":g1 owl:onProperty :q; owl:someValuesFrom xsd:string .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :a .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a,xsd:string .",
      ":g5 owl:onProperty :p; owl:someValuesFrom :a,owl:Thing .",
      ":p rdfs:subPropertyOf :q .",
      ":a owl:equivalentClass :b .",
    ],
    {
      OWLDataPropertyDomainAxiom: 1,
      OWLSubDataPropertyOfAxiom: 1,
      OWLEquivalentClassesAxiom: 1,
    },
  ],
  [
    "opposed links retain both independent conclusions",
    [
      ":q rdfs:domain :a .",
      ":b owl:equivalentClass :a .",
      ":a owl:equivalentClass :b .",
      ":g3 owl:onProperty :q; owl:someValuesFrom :a,xsd:string .",
      ":g4 owl:onProperty :q; owl:someValuesFrom :b .",
    ],
    { OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "opposing reverse votes cannot keep a provisional proof alive",
    [
      ":p rdfs:domain :a .",
      ":g1 owl:onProperty :q; owl:someValuesFrom xsd:string .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :a .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a,xsd:string .",
      ":g5 owl:onProperty :p; owl:someValuesFrom :a,owl:Thing .",
    ],
    { OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "a component without grouped restrictions settles independently",
    [
      ":p rdfs:subPropertyOf :q .",
      ":q rdfs:domain :b .",
      ":b owl:equivalentClass :a .",
      ":g3 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":g4 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g5 owl:onProperty :q; owl:someValuesFrom :b .",
    ],
    {
      OWLDataPropertyDomainAxiom: 1,
      OWLEquivalentClassesAxiom: 1,
      OWLSubDataPropertyOfAxiom: 1,
    },
  ],
  [
    "an unrelated group cannot change an independent component",
    [
      ":p rdfs:subPropertyOf :q .",
      ":q rdfs:domain :b .",
      ":b owl:equivalentClass :a .",
      ":g3 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":g4 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g5 owl:onProperty :q; owl:someValuesFrom :b .",
      ":g9 owl:onProperty :other; owl:someValuesFrom :c,:d .",
    ],
    {
      OWLDataPropertyDomainAxiom: 1,
      OWLEquivalentClassesAxiom: 1,
      OWLSubDataPropertyOfAxiom: 1,
    },
  ],
  [
    "a pending component settles before a range consumer",
    [
      ":g0 owl:onProperty :q,:s; owl:someValuesFrom owl:Thing .",
      ":g1 owl:onProperty :p,:t; owl:someValuesFrom xsd:string .",
      ":q rdfs:range :a .",
      ":r rdfs:subPropertyOf :p .",
      ":g4 owl:onProperty :r; owl:someValuesFrom :a .",
    ],
    { OWLObjectPropertyRangeAxiom: 1, OWLSubDataPropertyOfAxiom: 1 },
  ],
  [
    "specific consumers see the remaining class proof",
    [
      ":q a owl:FunctionalProperty .",
      ":r rdfs:domain :a .",
      ":g2 owl:onProperty :q,:r; owl:someValuesFrom :b .",
      ":g3 owl:onProperty :r; owl:someValuesFrom xsd:string .",
      ":g4 owl:onProperty :r; owl:someValuesFrom :a .",
      ":g5 owl:onProperty :q; owl:someValuesFrom :a .",
    ],
    { OWLFunctionalObjectPropertyAxiom: 1, OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "cyclic equivalents see a domain established after the first link",
    [
      ":b owl:equivalentClass :a .",
      ":a owl:equivalentClass :b .",
      ":k a owl:ObjectProperty .",
      ":k rdfs:domain :a .",
      ":g4 owl:onProperty :q; owl:someValuesFrom xsd:string,:b .",
    ],
    {
      OWLEquivalentClassesAxiom: 1,
      OWLDatatypeDefinitionAxiom: 0,
      OWLObjectPropertyDomainAxiom: 1,
    },
  ],
  [
    "a grouped property does not type its own domain as a datatype",
    [
      ":p rdfs:domain :a .",
      ":g1 owl:onProperty :p; owl:someValuesFrom :b,xsd:string .",
      ":g2 owl:onProperty :p,:q; owl:someValuesFrom :a .",
      ":q a owl:FunctionalProperty .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLFunctionalObjectPropertyAxiom: 1 },
  ],
  [
    "a newly grounded component reaches every unresolved member",
    [
      ":q rdfs:subPropertyOf :p .",
      ":g1 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":g2 owl:onProperty :q; owl:someValuesFrom :a,:b .",
      ":p rdfs:domain :a .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLSubDataPropertyOfAxiom: 1 },
  ],
  [
    "agreeing reverse support survives a singleton withdrawal",
    [
      ":p rdfs:domain :b .",
      ":g1 owl:onProperty :k; owl:someValuesFrom xsd:string,:b,:a .",
      ":g2 owl:onProperty :q,:p; owl:someValuesFrom :a .",
      ":g3 owl:onProperty :q; owl:someValuesFrom :b .",
    ],
    { OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "agreeing forward support survives a provisional singleton",
    [
      ":p a owl:DatatypeProperty .",
      ":r rdfs:domain :b .",
      ":g2 owl:onProperty :r,:p; owl:someValuesFrom :a,:b .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :b .",
    ],
    { OWLDataPropertyDomainAxiom: 1 },
  ],
  [
    "a range constrains one specific use",
    [
      ":r rdfs:range :a .",
      ":g1 owl:onProperty :p,:k; owl:someValuesFrom owl:Thing .",
      ":g2 owl:onProperty :r,:s; owl:someValuesFrom xsd:string .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
    ],
    { OWLDataPropertyRangeAxiom: 1, OWLObjectPropertyAssertionAxiom: 8 },
  ],
  [
    "a range constrains repeated specific uses",
    [
      ":r rdfs:range :a .",
      ":g1 owl:onProperty :p,:k; owl:someValuesFrom owl:Thing .",
      ":g2 owl:onProperty :r,:s; owl:someValuesFrom xsd:string .",
      ":g3 owl:onProperty :p; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :p; owl:someValuesFrom :a .",
    ],
    { OWLDataPropertyRangeAxiom: 1, OWLObjectPropertyAssertionAxiom: 10 },
  ],
  [
    "an equivalence can share independent support with a reverse selection",
    [
      ":p rdfs:domain :b .",
      ":b owl:equivalentClass :a .",
      ":g2 owl:onProperty :k; owl:someValuesFrom xsd:string,:b .",
      ":g3 owl:onProperty :q,:p; owl:someValuesFrom :a .",
      ":g4 owl:onProperty :q; owl:someValuesFrom :b .",
    ],
    { OWLDataPropertyDomainAxiom: 1, OWLDatatypeDefinitionAxiom: 1 },
  ],
])("%s", async (_name, statements, kinds) => {
  const inputs = orders(declarations, statements);
  for (let i = 1; i < statements.length; i++) {
    const swapped = statements.slice();
    [swapped[i - 1], swapped[i]] = [swapped[i], swapped[i - 1]];
    inputs.push([declarations, ...swapped].join("\n"));
  }
  await expectModel(inputs, kinds);
});

test("mutually dependent sibling withdrawals keep the incompatible-role diagnostic", async () => {
  const rows = [
    ":p a owl:DatatypeProperty .",
    ":r rdfs:domain :b .",
    ":g2 owl:onProperty :r,:p; owl:someValuesFrom :a,:b .",
    ":g3 owl:onProperty :p; owl:someValuesFrom :b .",
    ":q a owl:ObjectProperty .",
    ":r rdfs:domain :a .",
    ":a owl:equivalentClass xsd:string .",
    ":g7 owl:onProperty :q; owl:someValuesFrom :a,:b .",
    ":g8 owl:onProperty :p; owl:someValuesFrom :a .",
  ];
  const swapped = rows.with(3, rows[8]).with(8, rows[3]);
  for (const body of [
    ...orders(declarations, rows),
    [declarations, ...swapped].join("\n"),
  ])
    for (const stream of [false, true])
      await expect(read(body, stream)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        reason: "RDF_INCOMPATIBLE_PROPERTY_ROLES",
      });
});

test("a cyclic import supplies a range from a specific use outside the replay queue", async () => {
  const root = ":root a owl:Ontology; owl:imports :leaf .";
  const leaf = ":leaf a owl:Ontology; owl:imports :root . :p rdfs:range :a .";
  const uses = [
    ":s owl:onProperty :p; owl:someValuesFrom xsd:string .",
    ":q a owl:FunctionalProperty .",
    ":t owl:onProperty :q; owl:someValuesFrom :a,:z .",
  ];
  for (const body of orders(root + "\n" + declarations, uses)) {
    for (const stream of [false, true]) {
      const manager = OWLManager.createOWLOntologyManager({
        documentLoader: {
          authorize: (iri) => iri.value === "urn:roles:leaf",
          load: () =>
            new StringDocumentSource(prefixes + "\n" + leaf, {
              format: "turtle",
              documentIRI: "urn:roles:leaf",
            }),
        },
      });
      const o = await read(body, stream, manager);
      expect(o.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size).toBe(1);
      const closure = [...manager.getImportsClosure(o)];
      expect(closure).toHaveLength(2);
      expect(
        closure.flatMap((entry) => [
          ...entry.getAxiomsByType("OWLDataPropertyRangeAxiom"),
        ]),
      ).toHaveLength(1);
    }
  }
});

test.each([
  ["", ":a"],
  [":p0 rdfs:domain :other .", ":a"],
  [
    ":h a owl:DatatypeProperty . :X rdfs:subClassOf [ owl:onProperty :h; owl:someValuesFrom [ owl:unionOf (:f0 :d) ] ] .",
    ":a",
  ],
  [":p0 rdfs:domain [ owl:unionOf (:other :four) ] .", ":a"],
  [":p0 rdfs:domain [ owl:unionOf (:other :four) ] .", ":other"],
])(
  "disconnected property chains settle without a full pass per transfer (%s with %s)",
  async (link, member) => {
    const observe = jest.spyOn(RoleProofIndex.prototype, "has");
    const measure = async (width) => {
      const uses = Array.from(
        { length: width },
        (_, i) =>
          `:p${i} rdfs:subPropertyOf :q${i} .
      :x${i} owl:onProperty :q${i}; owl:someValuesFrom :f${i} .
      :y${i} owl:onProperty :p${i + 1}; owl:someValuesFrom :f${i} .`,
      );
      observe.mockClear();
      const model = await read(
        `${declarations} ${link} :p0 a owl:DatatypeProperty . :p${width} a owl:FunctionalProperty .
      :g owl:onProperty :k; owl:someValuesFrom ${member},:b .
      ${uses.join("\n")}`,
        false,
      );
      expect(model.getAxiomsByType("OWLSubDataPropertyOfAxiom").size).toBe(
        width,
      );
      expect(model.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size).toBe(
        1,
      );
      expect(
        model.getAxiomsByType("OWLObjectPropertyAssertionAxiom").size,
      ).toBe(4 * width + 3);
      return observe.mock.calls.length;
    };
    try {
      const small = await measure(8);
      expect(small).toBeGreaterThan(8);
      expect(await measure(32)).toBeLessThan(small * 5);
    } finally {
      observe.mockRestore();
    }
  },
);

test.each([
  [
    "overlapping singleton",
    5,
    (i) =>
      `:g${i + 1} owl:onProperty :p${i + 1}; owl:someValuesFrom ${i ? ":f" + i : "xsd:string"},:f${i + 1} . :s${i + 1} owl:onProperty :p${i + 1}; owl:someValuesFrom :f${i + 1} .`,
  ],
  [
    "mixed component",
    5,
    (i) =>
      `:g${i} owl:onProperty :p${i},:h${i}; owl:someValuesFrom :f${i} . :s${i} owl:onProperty :h${i}; owl:someValuesFrom :f${i} . :p${i + 1} rdfs:subPropertyOf :h${i} .`,
  ],
  [
    "chain",
    3,
    (i) =>
      `:s${i} owl:onProperty :p${i},:p${i + 1}; owl:someValuesFrom :f${i} .`,
  ],
  [
    "shared component",
    3,
    (i) =>
      `:p${i + 1} rdfs:subPropertyOf :p0 . :s${i} owl:onProperty :p${i + 1}; owl:someValuesFrom :a${i},:b${i} .`,
  ],
  [
    "range",
    3,
    (i) =>
      `:p${i} rdfs:range :f${i} . :s${i} owl:onProperty :p${i + 1}; owl:someValuesFrom :f${i},:x${i} .`,
  ],
  [
    "singleton",
    5,
    (i) =>
      `:s${i} owl:onProperty :p${i}; owl:someValuesFrom :f${i},:x${i} . :t${i} owl:onProperty :p${i + 1}; owl:someValuesFrom :f${i} .`,
  ],
])(
  "grouped role lookup and proof inputs grow with the number of uses (%s)",
  async (_shape, assertions, row) => {
    const observer = jest.spyOn(RoleProofIndex.prototype, "has");
    const replace = jest.spyOn(RoleProofIndex.prototype, "replaceBatch");
    const run = async (n) => {
      const body = Array.from({ length: n }, (_, i) => row(i));
      observer.mockClear();
      replace.mockClear();
      const o = await read(
        `${declarations} :p0 a owl:DatatypeProperty . :p${n} a owl:FunctionalProperty . ${body.toReversed().join("\n")}`,
        false,
      );
      expect(o.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size).toBe(1);
      expect(o.getAxiomsByType("OWLObjectPropertyAssertionAxiom").size).toBe(
        assertions * n,
      );
      let inputs = 0;
      for (const [batch] of replace.mock.calls)
        for (const edge of batch.values()) inputs += edge?.inputs.size ?? 0;
      return { lookups: observer.mock.calls.length, inputs };
    };
    try {
      const small = await run(8);
      const large = await run(32);
      for (const key of ["lookups", "inputs"]) {
        expect(small[key]).toBeGreaterThan(8);
        expect(large[key]).toBeLessThan(5 * small[key]);
      }
    } finally {
      observer.mockRestore();
      replace.mockRestore();
    }
  },
);

test("projects a shared range in batches across competing properties", async () => {
  const project = jest.spyOn(RoleProofIndex.prototype, "withoutRules");
  const count = async (width) => {
    const subjects = Array.from(
      { length: width },
      (_, i) =>
        `:k${i} rdfs:range :a .
       :c${i} owl:onProperty :k${i}; owl:someValuesFrom :i .
       :d${i} owl:onProperty :k${i}; owl:someValuesFrom :j .`,
    );
    project.mockClear();
    const o = await read(
      `${header} ${domain} ${equivalence}
      :i a owl:Class . :j a rdfs:Datatype . ${subjects.join("\n")}`,
      false,
    );
    expect(o.getAxiomsByType("OWLObjectPropertyRangeAxiom").size).toBe(width);
    return project.mock.calls.length;
  };
  try {
    const small = await count(4);
    expect(small).toBeGreaterThan(0);
    expect(await count(32)).toBe(small);
  } finally {
    project.mockRestore();
  }
});

test.each(["", ":k rdfs:range xsd:string ."])(
  "ties need independent and consistent range evidence (%s)",
  async (extra) => {
    const inputs = orders(
      `${range} ${domain} ${extra ? equivalence : ""} ${extra}`,
      competing,
    );
    for (const body of inputs)
      await expect(read(body, false)).rejects.toMatchObject({
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      });
  },
);

test("a different blocked filler retains its independent opposing proof", async () => {
  const inputs = orders(
    `${header} ${other} :h rdfs:domain :c . :z owl:onProperty :h; owl:someValuesFrom xsd:string .`,
    blocked,
  );
  for (const body of inputs) {
    for (const stream of [false, true])
      await expect(read(body, stream)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      });
    const explicit = await read(body + "\n:q a owl:ObjectProperty .", false);
    expect(
      explicit.getAxiomsByType("OWLFunctionalObjectPropertyAxiom").size,
    ).toBe(1);
    expect(explicit.getAxiomsByType("OWLDatatypeDefinitionAxiom").size).toBe(1);
    const profile = await new OWL2DLProfile().checkOntology(explicit, {
      sourceAssessment: true,
    });
    expect(profile.violations).toContainEqual(
      expect.objectContaining({ code: "CLASS_DATATYPE_COLLISION" }),
    );
  }
  const manager = OWLManager.createOWLOntologyManager();
  const named = ":root a owl:Ontology .\n" + inputs[0];
  const id = manager
    .getOWLDataFactory()
    .getOWLOntologyID(IRI.create("urn:roles:root"));
  await expect(read(named, true, manager)).rejects.toMatchObject({
    reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
  });
  expect(manager.getOntology(id)).toBeUndefined();
  const retry = await read(
    named + "\n:q a owl:DatatypeProperty .",
    false,
    manager,
  );
  expect(manager.getOntology(id)).toBe(retry);
  expect(retry.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size).toBe(1);
  await expectModel(
    inputs.map((body) => body.replace(":k rdfs:domain :b .", "")),
    {
      OWLFunctionalDataPropertyAxiom: 1,
      OWLDatatypeDefinitionAxiom: 1,
    },
  );
});

test("opposing groups cannot supply their own veto through a shared property", async () => {
  const inputs = orders(`${header} ${domain} ${equivalence}`, groups);
  await expectModel(inputs, {
    OWLFunctionalObjectPropertyAxiom: 1,
    OWLFunctionalDataPropertyAxiom: 0,
    OWLEquivalentClassesAxiom: 1,
    OWLDatatypeDefinitionAxiom: 0,
    OWLObjectPropertyAssertionAxiom: 14,
  });
  await expectModel(orders(`${header} ${dataRange} ${equivalence}`, groups), {
    OWLFunctionalDataPropertyAxiom: 1,
    OWLFunctionalObjectPropertyAxiom: 0,
    OWLDatatypeDefinitionAxiom: 1,
    OWLEquivalentClassesAxiom: 0,
    OWLObjectPropertyAssertionAxiom: 14,
  });
});

test("subproperties keep the same independently supported role as the domain owner", async () => {
  const inputs = orders("", [
    header,
    domain,
    other,
    ":q rdfs:subPropertyOf :h .",
  ]);
  await expectModel(inputs, {
    OWLFunctionalDataPropertyAxiom: 1,
    OWLFunctionalObjectPropertyAxiom: 0,
    OWLDataPropertyDomainAxiom: 1,
    OWLSubDataPropertyOfAxiom: 1,
    OWLObjectPropertyAssertionAxiom: 10,
  });
  await expectModel(
    inputs.map((body) => body + "\n:h a owl:ObjectProperty ."),
    {
      OWLFunctionalObjectPropertyAxiom: 1,
      OWLObjectPropertyDomainAxiom: 1,
      OWLSubObjectPropertyOfAxiom: 1,
    },
  );
  for (const body of inputs)
    await expect(
      read(
        body + "\n:h a owl:ObjectProperty . :q a owl:DatatypeProperty .",
        false,
      ),
    ).rejects.toMatchObject({ reason: "RDF_INCOMPATIBLE_PROPERTY_ROLES" });
});
