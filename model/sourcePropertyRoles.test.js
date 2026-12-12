import { jest } from "@jest/globals";
import { OWLManager, OWL2DLProfile, StringDocumentSource } from "../index.js";
import { RoleProofIndex } from "../internal/mapping/roleProofIndex.js";

const prefixes = `@prefix : <urn:roles:> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .`;
const load = (body, mode = "preserve") =>
  OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
    new StringDocumentSource(`${prefixes}\n${body}`, { format: "turtle" }),
    { parsingMode: mode },
  );
const punned =
  ":p a owl:ObjectProperty, owl:DatatypeProperty . :A a owl:Class .";

test.each([
  ":b a rdfs:Datatype . :c a owl:Class .",
  ":c a owl:Class . :b a rdfs:Datatype .",
])(
  "requires independent support when grouped fillers disagree (%s)",
  async (declarations) => {
    for (const fillers of [":a, :b, :c", ":c, :b, :a"]) {
      const body = `
        owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
        :a a rdfs:Datatype . ${declarations}
        :t owl:onProperty :r; owl:someValuesFrom :c . :r rdfs:domain :a .
        :q a owl:FunctionalProperty . :s owl:onProperty :q; owl:someValuesFrom ${fillers} .`;
      await expect(load(body)).rejects.toMatchObject({
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      });
      for (const [type, kind] of [
        ["DatatypeProperty", "OWLFunctionalDataPropertyAxiom"],
        ["ObjectProperty", "OWLFunctionalObjectPropertyAxiom"],
      ]) {
        const o = await load(body + "\n:q a owl:" + type + " .");
        expect([...o.getAxiomsByType(kind)]).toMatchObject([
          { property: { iri: { value: "urn:roles:q" } } },
        ]);
      }
    }
  },
);

test.each(
  [false, true].flatMap((reverse) =>
    [false, true].map((inferred) => [reverse, inferred]),
  ),
)(
  "does not export a disputed grouped choice to another property (reverse=%s, inferred=%s)",
  async (reverse, inferred) => {
    const evidence = inferred
      ? `
      :k a owl:DatatypeProperty . :h a owl:ObjectProperty .
      :t1 owl:onProperty :k; owl:someValuesFrom :a .
      :t2 owl:onProperty :h; owl:someValuesFrom :b .`
      : ":a a rdfs:Datatype . :b a owl:Class .";
    const rows = [
      ":s owl:onProperty :p, :q; owl:someValuesFrom :a, :b .",
      ":t owl:onProperty :p, :r; owl:someValuesFrom :a .",
      ":u owl:onProperty :p, :r; owl:someValuesFrom :b .",
    ];
    if (reverse) rows.reverse();
    for (let i = 0; i < rows.length; i++) {
      const body = `
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      ${evidence} :q a owl:FunctionalProperty .
      ${[...rows.slice(i), ...rows.slice(0, i)].join("\n")}`;
      await expect(load(body)).rejects.toMatchObject({
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      });
      const resolved = await load(body + "\n:p a owl:DatatypeProperty .");
      expect([
        ...resolved.getAxiomsByType("OWLFunctionalDataPropertyAxiom"),
      ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
    }
  },
);

test.each([false, true])(
  "settles declared properties before component-derived ones (reverse=%s)",
  async (reverse) => {
    const rows = ["p", "q", "r"].map(
      (p) => `:s${p} owl:onProperty :${p}; owl:someValuesFrom :a .`,
    );
    if (reverse) rows.reverse();
    for (let i = 0; i < rows.length; i++) {
      const ontology = await load(`
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      :p rdfs:subPropertyOf :h . :h a owl:DatatypeProperty .
      :q a owl:ObjectProperty . :r a owl:FunctionalProperty .
      ${[...rows.slice(i), ...rows.slice(0, i)].join("\n")}`);
      expect([
        ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
      ]).toMatchObject([{ property: { iri: { value: "urn:roles:r" } } }]);
    }
  },
);

test.each([false, true])(
  "withdraws previously grounded group votes when a tie emerges (reverse=%s)",
  async (reverse) => {
    const evidence = [
      ":c owl:equivalentClass :b .",
      ":r a owl:ObjectProperty; rdfs:range :c .",
    ];
    if (reverse) evidence.reverse();
    const body = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :a a rdfs:Datatype . :p a owl:FunctionalProperty .
    :s owl:onProperty :p,:q; owl:someValuesFrom :a .
    :t owl:onProperty :p,:q; owl:someValuesFrom :b .`;
    expect(
      (await load(body)).getAxiomsByType("OWLFunctionalDataPropertyAxiom").size,
    ).toBe(1);
    await expect(load(body + "\n" + evidence.join("\n"))).rejects.toMatchObject(
      { reason: "RDF_AMBIGUOUS_PROPERTY_ROLE" },
    );
  },
);

test.each([false, true])(
  "treats inverse property expressions as grounded object properties (reverse=%s)",
  async (reverse) => {
    const rows = [
      ":s owl:onProperty _:i,:q; owl:someValuesFrom :a,:b .",
      ":t owl:onProperty _:i,:r; owl:someValuesFrom :a .",
      ":u owl:onProperty _:i,:r; owl:someValuesFrom :b .",
    ];
    if (reverse) rows.reverse();
    const ontology = await load(`
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :a a rdfs:Datatype . :b a owl:Class . :q a owl:FunctionalProperty . _:i owl:inverseOf :op .
    ${rows.join("\n")}`);
    expect([
      ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
    ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
  },
);

test.each([false, true])(
  "keeps conflicting claims off downstream equivalences and property votes (reverse=%s)",
  async (reverse) => {
    const header = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :a a owl:Class . :q a owl:FunctionalProperty . :p a owl:DatatypeProperty . :r a owl:ObjectProperty .`;
    const first = ":s owl:onProperty :p,:q; owl:someValuesFrom :a,:b .";
    const join = (rows) => (reverse ? rows.toReversed() : rows).join("\n");
    const grouped = await load(
      header +
        "\n:b owl:equivalentClass :z .\n" +
        join([first, ":t owl:onProperty :r,:q; owl:someValuesFrom :b ."]),
    );
    const singletons = await load(
      header +
        "\n" +
        first +
        "\n" +
        join([
          ":t owl:onProperty :p; owl:someValuesFrom :b .",
          ":u owl:onProperty :r; owl:someValuesFrom :b .",
        ]),
    );
    expect(grouped.getAxiomsByType("OWLDatatypeDefinitionAxiom").size).toBe(0);
    expect(grouped.getAxiomsByType("OWLEquivalentClassesAxiom").size).toBe(1);
    for (const ontology of [grouped, singletons]) {
      expect([
        ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
      ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
      expect(
        ontology.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size,
      ).toBe(0);
    }
  },
);

test("keeps a contested range out of the evidence for a blocked singleton", async () => {
  const body = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :i a owl:Class . :j a rdfs:Datatype . :q a owl:FunctionalProperty . :h rdfs:range :b .
    :p a owl:DatatypeProperty . :r a owl:ObjectProperty .
    :s0 owl:onProperty :p; owl:someValuesFrom :b . :s1 owl:onProperty :r; owl:someValuesFrom :b .
    :sq owl:onProperty :q; owl:someValuesFrom :b .`;
  const cls = ":sh owl:onProperty :h; owl:someValuesFrom :i .";
  const data = ":sj owl:onProperty :h; owl:someValuesFrom :j .";
  for (const order of [
    [cls, data],
    [data, cls],
  ])
    await expect(load([body, ...order].join("\n"))).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
  for (const [row, kind] of [
    [cls, "OWLFunctionalObjectPropertyAxiom"],
    [data, "OWLFunctionalDataPropertyAxiom"],
  ]) {
    const ontology = await load(body + "\n" + row);
    expect([...ontology.getAxiomsByType(kind)]).toMatchObject([
      { property: { iri: { value: "urn:roles:q" } } },
    ]);
  }
});

test.each([false, true])(
  "keeps a replayed claim dependent on its domain proof (reverse=%s)",
  async (reverse) => {
    const rows = [
      ":p a owl:DatatypeProperty . :r a owl:ObjectProperty . :s0 owl:onProperty :p; owl:someValuesFrom :b . :s1 owl:onProperty :r; owl:someValuesFrom :b .",
      ":h rdfs:domain :b . :b owl:equivalentClass :j . :j a rdfs:Datatype .",
      ":sh owl:onProperty :h; owl:someValuesFrom :j .",
    ];
    if (reverse) rows.reverse();
    const ontology = await load(`
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    ${rows.join("\n")}`);
    expect(ontology.getAxiomsByType("OWLEquivalentClassesAxiom").size).toBe(1);
    expect(ontology.getAxiomsByType("OWLDatatypeDefinitionAxiom").size).toBe(0);
  },
);

test.each([false, true])(
  "checks opposing split groups before assigning a shared filler (reverse=%s)",
  async (reverse) => {
    const rows = [
      ":i a owl:Class . :b owl:equivalentClass :z .",
      ":t owl:onProperty :q; owl:someValuesFrom :i,xsd:string,:b .",
      ":u owl:onProperty :v; owl:someValuesFrom :i,xsd:string,:b .",
      ":x owl:onProperty :q,:a; owl:someValuesFrom xsd:string .",
      ":y owl:onProperty :v,:c; owl:someValuesFrom :i .",
    ];
    if (reverse) rows.reverse();
    const ontology = await load(`
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    ${rows.join("\n")}`);
    expect(ontology.getAxiomsByType("OWLEquivalentClassesAxiom").size).toBe(1);
    expect(ontology.getAxiomsByType("OWLDatatypeDefinitionAxiom").size).toBe(0);
  },
);

test.each([false, true])(
  "replays blocked singletons with independent domain evidence (extra group=%s)",
  async (extra) => {
    const body = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :p a owl:DatatypeProperty . :r a owl:ObjectProperty .
    :s0 owl:onProperty :p; owl:someValuesFrom :b . :s1 owl:onProperty :r; owl:someValuesFrom :b .
    :q a owl:FunctionalProperty . :h rdfs:domain :b .
    :z owl:onProperty :h; owl:someValuesFrom xsd:string .
    :s owl:onProperty :q; owl:someValuesFrom :b .
    ${extra ? ":t owl:onProperty :q,:v; owl:someValuesFrom xsd:string ." : ""}`;
    const competing =
      ":i a owl:Class . :sh owl:onProperty :h; owl:someValuesFrom :i .";
    for (const input of [
      body,
      body + "\n" + competing,
      competing + "\n" + body,
    ]) {
      const ontology = await load(input);
      expect([
        ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
      ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
      expect(
        ontology.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size,
      ).toBe(0);
    }
  },
);

test.each([":a", ":a,xsd:int"])(
  "vetoes replay from a filler with independent opposing proofs (%s)",
  async (fillers) => {
    const body = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :p a owl:DatatypeProperty . :r a owl:ObjectProperty .
    :s0 owl:onProperty :p; owl:someValuesFrom :b . :s1 owl:onProperty :r; owl:someValuesFrom :b .
    :q a owl:FunctionalProperty . :sq owl:onProperty :q; owl:someValuesFrom :b .
    :h rdfs:domain :b . :z owl:onProperty :h; owl:someValuesFrom xsd:string .`;
    const opposing = `:a owl:equivalentClass :b . :u owl:onProperty :p; owl:someValuesFrom ${fillers} .`;
    for (const input of [body + "\n" + opposing, opposing + "\n" + body]) {
      await expect(load(input)).rejects.toMatchObject({
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      });
      const declared = await load(input + "\n:q a owl:ObjectProperty .");
      expect(
        declared.getAxiomsByType("OWLFunctionalObjectPropertyAxiom").size,
      ).toBe(1);
      expect(declared.getAxiomsByType("OWLDatatypeDefinitionAxiom").size).toBe(
        1,
      );
      expect(declared.getAxiomsByType("OWLDataPropertyDomainAxiom").size).toBe(
        1,
      );
    }
  },
);

test("replaces repeated blocked singleton choices in one batch per pass", async () => {
  const count = 16;
  const rows = Array.from(
    { length: count },
    (_, i) => `:a${i} owl:onProperty :q; owl:someValuesFrom :b .`,
  );
  const members = Array.from({ length: 8 * count }, (_, i) => ":d" + i);
  const observe = jest.spyOn(RoleProofIndex.prototype, "replaceBatch");
  try {
    const ontology = await load(`
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      :p a owl:DatatypeProperty . :r a owl:ObjectProperty .
      :s0 owl:onProperty :p; owl:someValuesFrom :b . :s1 owl:onProperty :r; owl:someValuesFrom :b .
      :q a owl:FunctionalProperty . :h rdfs:domain :b .
      :z owl:onProperty :h; owl:someValuesFrom xsd:string .
      ${rows.join("\n")}
      :sB owl:onProperty :q; owl:someValuesFrom :late .
      :k rdfs:subPropertyOf :h; rdfs:domain :late .
      :q rdfs:range [owl:unionOf (${members.join(" ")}) ] .`);
    expect(ontology.getAxiomCount()).toBe(2 * count + 17);
    expect(
      ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom").size,
    ).toBe(1);
    expect(
      observe.mock.calls.some(([batch, wake]) => wake && batch.size >= count),
    ).toBe(true);
  } finally {
    observe.mockRestore();
  }
});

test.each([false, true])(
  "propagates only an independent property role through a split group (reverse=%s)",
  async (reverse) => {
    const header = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :q a owl:FunctionalProperty . :i a owl:Class . :b owl:equivalentClass :z .`;
    const split = ":t owl:onProperty :q; owl:someValuesFrom :i,xsd:string,:b .";
    for (const filler of ["xsd:int", "xsd:int,xsd:boolean"]) {
      const rows = [
        split,
        `:s owl:onProperty :q; owl:someValuesFrom ${filler} .`,
      ];
      if (reverse) rows.reverse();
      const ontology = await load(header + "\n" + rows.join("\n"));
      expect(
        ontology.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size,
      ).toBe(1);
      expect([
        ...ontology.getAxiomsByType("OWLDatatypeDefinitionAxiom"),
      ]).toMatchObject([{ datatype: { iri: { value: "urn:roles:b" } } }]);
    }
    await expect(load(header + "\n" + split)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
  },
);

test.each([false, true])(
  "removes filler-only inverse selections when a group splits (reverse=%s)",
  async (reverse) => {
    const links = [
      ":u owl:equivalentClass :i .",
      ":k a owl:DatatypeProperty; rdfs:domain :u .",
    ];
    if (reverse) links.reverse();
    await expect(
      load(`
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :q a owl:FunctionalProperty . :p a owl:DatatypeProperty . :y rdfs:subPropertyOf :p .
    :s owl:onProperty :q; owl:someValuesFrom :b . _:j owl:inverseOf :o .
    :t owl:onProperty _:j,:y; owl:someValuesFrom :i,xsd:string,:b .
    ${links.join("\n")}`),
    ).rejects.toMatchObject({ reason: "RDF_AMBIGUOUS_PROPERTY_ROLE" });
  },
);

test.each([false, true])(
  "retracts a split group's provisional choice while retaining independent roles (reverse=%s)",
  async (reverse) => {
    const links = [
      ":u owl:equivalentClass :i .",
      ":k a owl:DatatypeProperty; rdfs:domain :u .",
    ];
    if (reverse) links.reverse();
    const ontology = await load(`
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :q a owl:FunctionalProperty . :t owl:onProperty :q; owl:someValuesFrom :i,xsd:string .
    :s owl:onProperty :q,:v; owl:someValuesFrom :i .
    ${links.join("\n")}`);
    expect([
      ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
    ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
    expect(
      ontology.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size,
    ).toBe(0);
  },
);

test.each(["", ":s owl:onProperty :v,:w; owl:someValuesFrom :d ."])(
  "requires an independent role for a split group with extra input '%s'",
  async (extra) => {
    const body = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :q a owl:FunctionalProperty . :t owl:onProperty :q; owl:someValuesFrom :i,xsd:string .
    :p a owl:DatatypeProperty; rdfs:domain :i . ${extra}`;
    await expect(load(body)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
    for (const [type, kind] of [
      ["DatatypeProperty", "OWLFunctionalDataPropertyAxiom"],
      ["ObjectProperty", "OWLFunctionalObjectPropertyAxiom"],
    ]) {
      const ontology = await load(body + "\n:q a owl:" + type + " .");
      expect([...ontology.getAxiomsByType(kind)]).toMatchObject([
        { property: { iri: { value: "urn:roles:q" } } },
      ]);
    }
  },
);

test.each([false, true])(
  "keeps opposing singleton claims out of component propagation (reverse=%s)",
  async (reverse) => {
    const rows = [
      ":X owl:onProperty :x; owl:someValuesFrom :b .",
      ":Y owl:onProperty :y; owl:someValuesFrom :b .",
    ];
    if (reverse) rows.reverse();
    const body = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :p a owl:DatatypeProperty . :r a owl:ObjectProperty .
    :s0 owl:onProperty :p; owl:someValuesFrom :b . :s1 owl:onProperty :r; owl:someValuesFrom :b .`;
    const ontology = await load(`${body}
    :x rdfs:subPropertyOf :p . :y rdfs:subPropertyOf :r . :b owl:equivalentClass :z .
    ${rows.join("\n")}`);
    expect(ontology.getAxiomsByType("OWLEquivalentClassesAxiom").size).toBe(1);
    expect(ontology.getAxiomsByType("OWLDatatypeDefinitionAxiom").size).toBe(0);
    const settled = await load(`${body}
    :q a owl:FunctionalProperty . :h rdfs:domain :b .
    :z owl:onProperty :h; owl:someValuesFrom xsd:string .
    :s owl:onProperty :q,:r; owl:someValuesFrom :b .
    ${reverse ? ":h a owl:DatatypeProperty ." : ""}`);
    expect([
      ...settled.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
    ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
  },
);

test("withdraws a contested filler once per pass across repeated groups", async () => {
  const observer = jest.spyOn(RoleProofIndex.prototype, "withdrawSelections");
  const work = async (count) => {
    observer.mockClear();
    const indices = Array.from({ length: count }, (_, i) => i);
    const ontology = await load(`
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      :p a owl:DatatypeProperty . :r a owl:ObjectProperty . :c a owl:Class .
      :proof owl:onProperty ${indices.map((i) => ":h" + i).join(",")}; owl:someValuesFrom :c .
      ${indices.map((i) => ":h" + i + " rdfs:domain :b .").join("\n")}
      :r1 owl:onProperty :r,:y; owl:someValuesFrom :b .
      ${indices.map((i) => ":p" + i + " owl:onProperty :p,:x; owl:someValuesFrom :b .").join("\n")}`);
    expect(ontology.getAxiomCount()).toBe(5 * count + 9);
    return observer.mock.calls.length;
  };
  try {
    const small = await work(16);
    expect(small).toBeGreaterThan(0);
    expect(await work(64)).toBe(small);
  } finally {
    observer.mockRestore();
  }
});

test.each([false, true])(
  "does not settle a split vote using only active fillers (reverse=%s)",
  async (reverse) => {
    const rows = [
      ":s owl:onProperty :p,:q; owl:someValuesFrom :a,:b .",
      ":t owl:onProperty :q; owl:someValuesFrom :i,xsd:string .",
    ];
    if (reverse) rows.reverse();
    const ontology = await load(`
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :a a owl:Class . :q a owl:FunctionalProperty . :p a owl:DatatypeProperty .
    :b a owl:Class,rdfs:Datatype . :p rdfs:domain :i .
    ${rows.join("\n")}`);
    expect([
      ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
    ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
    expect(
      ontology.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size,
    ).toBe(0);
  },
);

test("keeps an annotation literal out of resource filler claims", async () => {
  const ontology = await load(`
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :a a owl:Class . :q a owl:FunctionalProperty . :p a owl:DatatypeProperty .
    owl:allValuesFrom a owl:AnnotationProperty .
    :s owl:onProperty :p,:q; owl:someValuesFrom :a; owl:allValuesFrom "x" .`);
  expect([
    ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
  ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
  expect([
    ...ontology.getAxiomsByType("OWLAnnotationAssertionAxiom"),
  ]).toMatchObject([
    {
      subject: { value: "urn:roles:s" },
      value: { kind: "OWLLiteral", lexicalForm: "x" },
    },
  ]);
});

test.each([":p, :q", ":q, :p"])(
  "uses only unopposed claims on shared untyped fillers (%s)",
  async (properties) => {
    const header = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :a a owl:Class . :q a owl:FunctionalProperty . :p a owl:DatatypeProperty .`;
    const first = `:s owl:onProperty ${properties}; owl:someValuesFrom :a,:b .`;
    const checks = [
      [":c a rdfs:Datatype .", "", "OWLFunctionalDataPropertyAxiom"],
      [
        ":c a rdfs:Datatype .",
        ":t owl:onProperty :u,:v; owl:someValuesFrom :d .",
        "OWLFunctionalDataPropertyAxiom",
      ],
      [
        ":r a owl:ObjectProperty .",
        ":t owl:onProperty :r; owl:someValuesFrom :b,:d .",
        "OWLFunctionalObjectPropertyAxiom",
      ],
      [
        ":b a owl:Class, rdfs:Datatype .",
        ":t owl:onProperty :q,:r; owl:someValuesFrom :c .",
        "OWLFunctionalObjectPropertyAxiom",
      ],
    ];
    for (const [evidence, second, expected] of checks) {
      for (const order of second
        ? [
            [first, second],
            [second, first],
          ]
        : [[first]]) {
        const ontology = await load([header, evidence, ...order].join("\n"));
        expect([...ontology.getAxiomsByType(expected)]).toMatchObject([
          { property: { iri: { value: "urn:roles:q" } } },
        ]);
      }
    }
  },
);

test("retains both declared filler roles and requires separate unambiguous evidence", async () => {
  const body = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :p a owl:DatatypeProperty . :a a owl:Class,rdfs:Datatype . :b a owl:Class .
    :q a owl:FunctionalProperty . :s owl:onProperty :p,:q; owl:someValuesFrom :a .`;
  await expect(load(body)).rejects.toMatchObject({
    reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
  });
  const ontology = await load(
    body + "\n:t owl:onProperty :q,:r; owl:someValuesFrom :b .",
  );
  expect(
    [...ontology.getAxiomsByType("OWLDeclarationAxiom")]
      .filter((a) => a.entity.iri.value === "urn:roles:a")
      .map((a) => a.entity.kind)
      .sort(),
  ).toEqual(["OWLClass", "OWLDatatype"]);
  expect([
    ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
  ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
});

test.each([":p, :q", ":q, :p"])(
  "selects the same grounded group vote in either statement order (%s)",
  async (properties) => {
    const rows = [
      `:s owl:onProperty ${properties}; owl:someValuesFrom :a,:b .`,
      ":t owl:onProperty :q,:r; owl:someValuesFrom :c .",
    ];
    for (const order of [rows, rows.toReversed()]) {
      const ontology = await load(`
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      :a a owl:Class . :c a rdfs:Datatype . :q a owl:FunctionalProperty . :p a owl:DatatypeProperty .
      ${order.join("\n")}`);
      expect([
        ...ontology.getAxiomsByType("OWLFunctionalDataPropertyAxiom"),
      ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
      expect(
        ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom").size,
      ).toBe(0);
    }
  },
);

test.each([":p, :q", ":q, :p"])(
  "shares newly grounded filler evidence across properties (%s)",
  async (properties) => {
    const body = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :s owl:onProperty ${properties}; owl:someValuesFrom :a, :b .
    :q a owl:FunctionalProperty . :p a owl:DatatypeProperty; rdfs:domain :a .
  `;
    const other =
      ":c a rdfs:Datatype . :t owl:onProperty :q,:r; owl:someValuesFrom :c .";
    for (const input of [body, body + other, other + body]) {
      const ontology = await load(input);
      expect([
        ...ontology.getAxiomsByType("OWLFunctionalDataPropertyAxiom"),
      ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
      expect(
        ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom").size,
      ).toBe(0);
    }
  },
);

test.each([":p, :q", ":q, :p"])(
  "ranks independently inferred properties before grouped fillers (%s)",
  async (properties) => {
    for (const fillers of [":a, :b", ":b, :a"]) {
      const ontology = await load(`
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      :s owl:onProperty ${properties}; owl:someValuesFrom ${fillers} .
      :q a owl:FunctionalProperty . :r a owl:DatatypeProperty .
      :p rdfs:subPropertyOf :r; rdfs:domain :a .
    `);
      expect([
        ...ontology.getAxiomsByType("OWLFunctionalDataPropertyAxiom"),
      ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
      expect(
        ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom").size,
      ).toBe(0);
    }
  },
);

test.each([false, true])(
  "settles directly grounded singleton restrictions before inferred fillers (reverse=%s)",
  async (reverse) => {
    const rows = ["a", "C"].map(
      (f, i) =>
        `:${i ? "B" : "A"} rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :${f} ] .`,
    );
    if (reverse) rows.reverse();
    const ontology = await load(`
    :seed a rdfs:Datatype; owl:equivalentClass :a . :q rdfs:domain :a . :C a owl:Class .
    ${rows.join("\n")}`);
    const expressions = [...ontology.getAxiomsByType("OWLSubClassOfAxiom")].map(
      (a) => a.superClass,
    );
    expect(expressions.map((e) => e.kind)).toEqual([
      "OWLObjectSomeValuesFrom",
      "OWLObjectSomeValuesFrom",
    ]);
    expect(expressions.map((e) => e.filler.iri.value).sort()).toEqual([
      "urn:roles:C",
      "urn:roles:a",
    ]);
  },
);

test.each([":p, :q, :r", ":q, :p, :r", ":r, :p, :q"])(
  "prefers direct property support and leaves equal conflicts unresolved (%s)",
  async (properties) => {
    const shared = `
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :s owl:onProperty ${properties}; owl:someValuesFrom :a . :r a owl:FunctionalProperty .`;
    const component = ":p rdfs:subPropertyOf :d . :d a owl:DatatypeProperty .";
    const ontology = await load(
      shared + component + " :q a owl:ObjectProperty .",
    );
    expect([
      ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
    ]).toMatchObject([{ property: { iri: { value: "urn:roles:r" } } }]);
    expect(
      ontology.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size,
    ).toBe(0);
    for (const tie of [
      ":p a owl:DatatypeProperty . :q a owl:ObjectProperty .",
      component + " :q rdfs:subPropertyOf :o . :o a owl:ObjectProperty .",
    ])
      await expect(load(shared + tie)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      });
  },
);

test.each([true, false])(
  "ranks a specific restriction above competing grouped uses (reverse=%s)",
  async (reverse) => {
    for (const properties of [":p, :q", ":q, :p"]) {
      const uses = [
        `:s owl:onProperty ${properties}; owl:someValuesFrom :D .`,
        ":t owl:onProperty :q; owl:someValuesFrom :C .",
      ];
      if (reverse) uses.reverse();
      const ontology = await load(`
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      :D a rdfs:Datatype . :C a owl:Class . :q a owl:FunctionalProperty .
      ${uses.join("\n")}`);
      expect([
        ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
      ]).toMatchObject([{ property: { iri: { value: "urn:roles:q" } } }]);
      expect(
        ontology.getAxiomsByType("OWLFunctionalDataPropertyAxiom").size,
      ).toBe(0);
    }
  },
);

test.each([true, false])(
  "withdraws a singleton selection whose filler also becomes its domain class (reverse=%s)",
  async (reverse) => {
    const rows = [
      ":a a rdfs:Datatype .",
      ":q rdfs:domain :a .",
      ":r a owl:ObjectProperty; rdfs:range :b .",
      ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :a ] .",
      ":B rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .",
    ];
    if (reverse) rows.reverse();
    for (let offset = 0; offset < rows.length; offset++) {
      const ontology = await load(
        [...rows.slice(offset), ...rows.slice(0, offset)].join("\n"),
      );
      const restrictions = [
        ...ontology.getAxiomsByType("OWLSubClassOfAxiom"),
      ].map((a) => a.superClass);
      expect(restrictions.map((r) => r.kind)).toEqual([
        "OWLObjectSomeValuesFrom",
        "OWLObjectSomeValuesFrom",
      ]);
      expect(restrictions.map((r) => r.filler.iri.value).sort()).toEqual([
        "urn:roles:a",
        "urn:roles:b",
      ]);
    }
  },
);

const loadPair = async (body, leaf, options = {}) => {
  const source = (name, content) =>
    new StringDocumentSource(prefixes + "\n" + content, {
      format: "turtle",
      documentIRI: "urn:roles:" + name,
    });
  const manager = OWLManager.createOWLOntologyManager({
    documentLoader: {
      authorize: (iri) => iri.value === "urn:roles:leaf",
      load: () => source("leaf", leaf),
    },
  });
  const root = await manager.loadOntologyFromOntologyDocument(
    source("root", body),
    { parsingMode: "preserve", ...options },
  );
  return [...manager.getImportsClosure(root)];
};

test.each([false, true])(
  "retries disconnected import components independently (reverse=%s)",
  async (reverse) => {
    const declarations = [
      ":a a rdfs:Datatype . :q a owl:ObjectProperty .",
      ":a2 a rdfs:Datatype .",
    ];
    const rows = ["", "2"].map(
      (n) => `
    :b${n} owl:equivalentClass :a${n} .
    :Y${n} rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p${n}; owl:someValuesFrom :b${n} ] .
    :p${n} rdfs:domain :b${n} .
    :a${n} owl:equivalentClass :b${n} .`,
    );
    rows[1] += `
    :C a owl:Class .
    :Z rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q2; owl:someValuesFrom :C ] .`;
    const both = reverse ? [1, 0] : [0, 1];
    for (const [order, merge] of [
      [[0], false],
      [[1], false],
      [both, false],
      [both, true],
    ]) {
      const closure = await loadPair(
        ":root a owl:Ontology; owl:imports :leaf . " +
          (merge ? ":p rdfs:domain :b2 . " : "") +
          order
            .map(
              (i) =>
                declarations[i] +
                `
      :X${i ? "2" : ""} rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q${i ? "2" : ""}; owl:someValuesFrom :b${i ? "2" : ""} ] .`,
            )
            .join("\n"),
        ":leaf a owl:Ontology; owl:imports :root . " +
          order.map((i) => rows[i]).join("\n"),
      );
      const all = (type) =>
        closure.flatMap((o) => [...o.getAxiomsByType(type)]);
      expect(all("OWLEquivalentClassesAxiom")).toHaveLength(order.length);
      expect(all("OWLObjectPropertyDomainAxiom")).toHaveLength(
        order.length + Number(merge),
      );
      expect(all("OWLSubClassOfAxiom").map((a) => a.superClass.kind)).toEqual(
        Array(2 * order.length + Number(order.includes(1))).fill(
          "OWLObjectSomeValuesFrom",
        ),
      );
    }
  },
);

test.each([false, true])(
  "distinguishes a local range from an imported echo (reverse=%s)",
  async (reverse) => {
    const statements = [
      ":b owl:equivalentClass :a .",
      ":Y rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :b ] .",
      ":p rdfs:domain :b .",
      ":a owl:equivalentClass :b .",
      ":q rdfs:range :v . :u a rdfs:Datatype; owl:equivalentClass :v . :v owl:equivalentClass :u .",
    ];
    if (reverse) statements.reverse();
    for (const domain of ["", ":p rdfs:domain :v ."]) {
      const [, leaf] = await loadPair(
        `
      :root a owl:Ontology; owl:imports :leaf .
      :a a rdfs:Datatype . :q a owl:ObjectProperty . ${domain}
      :X rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .`,
        ":leaf a owl:Ontology; owl:imports :root . " + statements.join("\n"),
      );
      expect(
        [...leaf.getAxiomsByType("OWLDatatypeDefinitionAxiom")]
          .map((a) => a.datatype.iri.value)
          .sort(),
      ).toEqual(["urn:roles:u", "urn:roles:v"]);
      expect(leaf.getAxiomsByType("OWLEquivalentClassesAxiom").size).toBe(1);
    }
  },
);

test.each([false, true])(
  "re-evaluates selections across cyclic imports (reverse: %s)",
  async (reverse) => {
    const statements = [
      ":b owl:equivalentClass :a .",
      ":Y rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :b ] .",
      ":p rdfs:domain :b .",
      ":a owl:equivalentClass :b .",
    ];
    if (reverse) statements.reverse();
    const closure = await loadPair(
      `
    :root a owl:Ontology; owl:imports :leaf .
    :a a rdfs:Datatype . :q a owl:ObjectProperty .
    :X rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .
  `,
      `
    :leaf a owl:Ontology; owl:imports :root .
    ${statements.join("\n")}
  `,
    );
    expect(closure).toHaveLength(2);
    const expressions = closure.flatMap((o) =>
      [...o.getAxiomsByType("OWLSubClassOfAxiom")].map((a) => a.superClass),
    );
    expect(expressions.map((e) => e.kind)).toEqual([
      "OWLObjectSomeValuesFrom",
      "OWLObjectSomeValuesFrom",
    ]);
    expect(expressions.map((e) => e.property.iri.value).sort()).toEqual([
      "urn:roles:p",
      "urn:roles:q",
    ]);
    expect(expressions.every((e) => e.filler.iri.value === "urn:roles:b")).toBe(
      true,
    );
    for (const kind of [
      "OWLEquivalentClassesAxiom",
      "OWLObjectPropertyDomainAxiom",
    ])
      expect(
        closure.reduce((sum, o) => sum + o.getAxiomsByType(kind).size, 0),
      ).toBe(1);
  },
);

test.each([":p, :q", ":q, :p"])(
  "settles independently typed class fillers before sharing inferred roles on %s",
  async (properties) => {
    const shared = `:s owl:onProperty ${properties}; owl:someValuesFrom :a .`;
    const direct =
      ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :C ] .";
    for (const rows of [
      [shared, direct],
      [direct, shared],
    ]) {
      const ontology = await load(`
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      ${rows.join("\n")}
      :p a owl:DatatypeProperty . :C a owl:Class .
    `);
      expect([...ontology.getAxiomsByType("OWLSubClassOfAxiom")]).toMatchObject(
        [
          {
            superClass: {
              kind: "OWLObjectSomeValuesFrom",
              property: { iri: { value: "urn:roles:q" } },
              filler: { iri: { value: "urn:roles:C" } },
            },
          },
        ],
      );
      expect(
        ontology.getAxiomsByType("OWLObjectPropertyAssertionAxiom").size,
      ).toBe(3);
    }
  },
);

test.each([false, true])(
  "settles independent cyclic-import proofs across a reversed chain (%s)",
  async (reverse) => {
    const edges = ["b", "c", "d", "e", "f"].map(
      (name, index) => `:${name} owl:equivalentClass :${"cdefa"[index]} .`,
    );
    if (reverse) edges.reverse();
    for (const [rootRole, leafRole] of [
      [":q a owl:ObjectProperty .", ""],
      [":r a owl:ObjectProperty . :q rdfs:subPropertyOf :r .", ""],
      ["", ":r a owl:ObjectProperty . :q rdfs:subPropertyOf :r ."],
    ]) {
      const closure = await loadPair(
        `
      :root a owl:Ontology; owl:imports :leaf . :a a rdfs:Datatype . ${rootRole}
      :X rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .
    `,
        `
      :leaf a owl:Ontology; owl:imports :root . ${leafRole}
      :a owl:equivalentClass :b . ${edges.join("\n")}
      :Y rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :b ] .
      :p rdfs:domain :b .
    `,
      );
      const all = (kind) =>
        closure.flatMap((o) => [...o.getAxiomsByType(kind)]);
      expect(all("OWLEquivalentClassesAxiom")).toHaveLength(6);
      expect(all("OWLDatatypeDefinitionAxiom")).toHaveLength(0);
      expect(all("OWLSubClassOfAxiom").map((a) => a.superClass.kind)).toEqual([
        "OWLObjectSomeValuesFrom",
        "OWLObjectSomeValuesFrom",
      ]);
    }
  },
);

test.each([":source", ":source, :loop", ":loop, :source"])(
  "does not reconsider unrelated datatype proofs when importing %s",
  async (imports) => {
    const bodies = new Map([
      [
        "urn:roles:source",
        ":source a owl:Ontology . :other a owl:ObjectProperty; rdfs:range :v .",
      ],
      [
        "urn:roles:loop",
        `:loop a owl:Ontology; owl:imports :leaf . :a a rdfs:Datatype . :q a owl:ObjectProperty .
      :X rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .`,
      ],
      [
        "urn:roles:leaf",
        `:leaf a owl:Ontology; owl:imports :loop . :b owl:equivalentClass :a .
      :Y rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :b ] .
      :p rdfs:domain :b . :a owl:equivalentClass :b .`,
      ],
    ]);
    const source = (documentIRI, body) =>
      new StringDocumentSource(prefixes + "\n" + body, {
        documentIRI,
        format: "turtle",
      });
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: {
        authorize: (iri) => bodies.has(iri.value),
        load: (iri) => source(iri.value, bodies.get(iri.value)),
      },
    });
    const root = await manager.loadOntologyFromOntologyDocument(
      source(
        "urn:roles:root",
        `:root a owl:Ontology; owl:imports ${imports} .
    :u a rdfs:Datatype . :v owl:equivalentClass :u . :u owl:equivalentClass :v .`,
      ),
      { parsingMode: "preserve" },
    );
    expect(
      [...root.getAxiomsByType("OWLDatatypeDefinitionAxiom")]
        .map((a) => a.datatype.iri.value)
        .sort(),
    ).toEqual(["urn:roles:u", "urn:roles:v"]);
    expect(root.getAxiomsByType("OWLEquivalentClassesAxiom").size).toBe(0);
  },
);

test.each(
  [false, true].flatMap((reverse) =>
    ["range", "domain", "component", "imported domain"].map((source) => [
      reverse,
      source,
    ]),
  ),
)(
  "retains a separately anchored datatype in a recurrent proof component (reverse=%s, source=%s)",
  async (reverse, source) => {
    const rows = [
      ":b owl:equivalentClass :a .",
      ":Y rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :b ] .",
      ":p rdfs:domain :b .",
      ":a owl:equivalentClass :b .",
      ":u a rdfs:Datatype . :u owl:equivalentClass :v . :v owl:equivalentClass :u .",
      ":k a owl:DatatypeProperty . :Z rdfs:subClassOf [ a owl:Restriction; owl:onProperty :k; owl:someValuesFrom :v ] .",
    ];
    if (source !== "imported domain") rows.push(":b owl:equivalentClass :v .");
    if (source !== "range")
      rows.push(":w a rdfs:Datatype; owl:equivalentClass :u .");
    if (source === "component")
      rows.push(":r a owl:ObjectProperty . :q rdfs:subPropertyOf :r .");
    if (reverse) rows.reverse();
    const [, leaf] = await loadPair(
      `
    :root a owl:Ontology; owl:imports :leaf . :a a rdfs:Datatype .
    ${source === "component" ? "" : ":q a owl:ObjectProperty ."}
    ${source === "range" ? ":q rdfs:range :v ." : ":p rdfs:domain :v ."}
    :X rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .
  `,
      ":leaf a owl:Ontology; owl:imports :root . " + rows.join("\n"),
    );
    expect(
      [...leaf.getAxiomsByType("OWLDatatypeDefinitionAxiom")]
        .map((a) => a.datatype.iri.value)
        .sort(),
    ).toEqual(
      source === "range"
        ? ["urn:roles:u", "urn:roles:v"]
        : ["urn:roles:u", "urn:roles:v", "urn:roles:w"],
    );
    const expressions = [...leaf.getAxiomsByType("OWLSubClassOfAxiom")].map(
      (a) => a.superClass,
    );
    expect(expressions.map((e) => e.kind).sort()).toEqual([
      "OWLDataSomeValuesFrom",
      "OWLObjectSomeValuesFrom",
    ]);
    expect(
      expressions.find((e) => e.kind === "OWLDataSomeValuesFrom").filler.iri
        .value,
    ).toBe("urn:roles:v");
  },
);

test.each([false, true])(
  "keeps a second datatype seed from clearing a recurrent dependency (reverse=%s)",
  async (reverse) => {
    const rows = [
      ":b owl:equivalentClass :a .",
      ":Y rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :b ] .",
      ":p rdfs:domain :b .",
      ":a owl:equivalentClass :b .",
      ":u a rdfs:Datatype; owl:equivalentClass :a .",
    ];
    if (reverse) rows.reverse();
    const closure = await loadPair(
      `
    :root a owl:Ontology; owl:imports :leaf .
    :a a rdfs:Datatype . :q a owl:ObjectProperty .
    :X rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .`,
      ":leaf a owl:Ontology; owl:imports :root . " + rows.join("\n"),
    );
    const all = (type) => closure.flatMap((o) => [...o.getAxiomsByType(type)]);
    expect(all("OWLDatatypeDefinitionAxiom")).toMatchObject([
      {
        datatype: { iri: { value: "urn:roles:u" } },
        dataRange: { iri: { value: "urn:roles:a" } },
      },
    ]);
    expect(all("OWLEquivalentClassesAxiom")).toHaveLength(1);
    expect(all("OWLSubClassOfAxiom").map((a) => a.superClass.kind)).toEqual([
      "OWLObjectSomeValuesFrom",
      "OWLObjectSomeValuesFrom",
    ]);
  },
);

test.each([false, true])(
  "uses built-in datatype support even without an unrelated literal (reverse=%s)",
  async (reverse) => {
    const restrictions = [
      ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom xsd:string ] .",
      ":B rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .",
    ];
    if (reverse) restrictions.reverse();
    for (const label of ["", ':z rdfs:label "abc" .']) {
      for (const annotation of [
        "",
        ":r a owl:AnnotationProperty; rdfs:range xsd:string .",
      ]) {
        const ontology = await load(`
      :b a owl:Class . :q rdfs:range [ owl:unionOf (:b :c) ] .
      ${restrictions.join("\n")} ${label} ${annotation}`);
        expect(
          [...ontology.getAxiomsByType("OWLSubClassOfAxiom")].map(
            (a) => a.superClass.kind,
          ),
        ).toEqual(["OWLDataSomeValuesFrom", "OWLDataSomeValuesFrom"]);
      }
      const direct = await load(`
        :b a owl:Class . :q rdfs:range xsd:string .
        ${restrictions.join("\n")} ${label}`);
      expect(
        [...direct.getAxiomsByType("OWLSubClassOfAxiom")].map(
          (a) => a.superClass.kind,
        ),
      ).toEqual(["OWLObjectSomeValuesFrom", "OWLObjectSomeValuesFrom"]);
    }
  },
);

test.each([
  [
    "keeps independent evidence from another singleton property",
    ":a a rdfs:Datatype . :k a owl:Class . :q rdfs:domain :a . :r rdfs:range :b, :k .",
    ["qa", "qb", "rk"],
    "OWLObjectSomeValuesFrom",
    8,
  ],
  [
    "settles subproperty evidence before a provisional filler",
    ":k a owl:ObjectProperty . :q rdfs:subPropertyOf :k . :d a rdfs:Datatype; owl:equivalentClass :a . :p rdfs:domain :a .",
    ["qc", "pa", "pc"],
    "OWLObjectSomeValuesFrom",
    8,
  ],
  [
    "prefers a direct filler over a conditional equivalent class",
    ":a a owl:Class . :d a rdfs:Datatype; owl:equivalentClass :b . :q rdfs:range :b .",
    ["qb", "qa"],
    "OWLObjectSomeValuesFrom",
    6,
  ],
  [
    "does not let sibling restrictions reaffirm their own provisional seed",
    ":a a rdfs:Datatype . :b a owl:Class . :p rdfs:domain :a, :b .",
    ["pa", "pb", "pc", "pd"],
    "OWLObjectSomeValuesFrom",
    8,
  ],
  [
    "recognizes a compatible domain as additional class evidence",
    ":d a rdfs:Datatype; owl:equivalentClass :a . :b a owl:Class . :p rdfs:domain :a . :q rdfs:domain :b .",
    ["pa", "pc", "qb", "qc"],
    "OWLObjectSomeValuesFrom",
    9,
  ],
  [
    "grounds a domain before reconsidering competing range evidence",
    ":a a rdfs:Datatype . :b a owl:Class . :r rdfs:domain :a . :q rdfs:range :b .",
    ["qa", "qb", "rb"],
    "OWLObjectSomeValuesFrom",
    7,
  ],
  [
    "propagates newly grounded restrictions before provisional guesses",
    ":a a rdfs:Datatype . :p a owl:ObjectProperty; rdfs:range :c . :b owl:equivalentClass :a .",
    ["rc", "rb", "qa", "qb"],
    "OWLObjectSomeValuesFrom",
    8,
  ],
  [
    "retains a filler supported independently of its provisional domain",
    ":a a rdfs:Datatype . :b a rdfs:Datatype . :q rdfs:domain :a, :c .",
    ["qa", "qc", "pb", "pc"],
    "OWLDataSomeValuesFrom",
    8,
  ],
  [
    "keeps independent filler support when both properties feed conditional links",
    ":a a rdfs:Datatype . :b a rdfs:Datatype . :q rdfs:domain :a, :c . :S a rdfs:Datatype . :r rdfs:range :b .",
    ["qa", "qc", "pb", "pc", "rS"],
    "OWLDataSomeValuesFrom",
    11,
  ],
])("%s", async (_, declarations, uses, kind, count) => {
  const rows = [
    declarations,
    ...uses.map(
      ([property, filler]) => `
    :${property}${filler} rdfs:subClassOf [ a owl:Restriction;
      owl:onProperty :${property}; owl:someValuesFrom :${filler} ] .`,
    ),
  ];
  for (const order of [rows, rows.toReversed()])
    for (let i = 0; i < order.length; i++) {
      const ontology = await load(
        [...order.slice(i), ...order.slice(0, i)].join("\n"),
      );
      expect(ontology.getAxiomCount()).toBe(count);
      expect(
        [...ontology.getAxiomsByType("OWLSubClassOfAxiom")].map(
          (a) => a.superClass.kind,
        ),
      ).toEqual(Array(uses.length).fill(kind));
    }
});

test.each([false, true])(
  "withdraws a stale independent vote before resolving a group (reverse=%s)",
  async (reverse) => {
    const rows = [
      ":b a owl:Class .",
      ":v owl:onProperty :c; owl:someValuesFrom :b, :d .",
      ":t owl:onProperty :q; owl:someValuesFrom :d .",
      ":s owl:onProperty :p, :q; owl:someValuesFrom :c, :d .",
      ":p a owl:DatatypeProperty .",
      ":q rdfs:domain :d .",
    ];
    if (reverse) rows.reverse();
    const o = await load(`
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    ${rows.join("\n")}`);
    expect([...o.getAxiomsByType("OWLDataPropertyDomainAxiom")]).toMatchObject([
      { property: { iri: { value: "urn:roles:q" } } },
    ]);
  },
);

test.each([false, true])(
  "uses a declared property before inferring from an equivalent filler (reverse=%s)",
  async (reverse) => {
    const rows = [
      ":r a owl:ObjectProperty . :a a rdfs:Datatype .",
      ":R rdfs:subClassOf [ a owl:Restriction; owl:onProperty :r; owl:someValuesFrom :b ] .",
      ":b owl:equivalentClass :a .",
      ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :a ] .",
      ":B rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .",
      ":q rdfs:range :b .",
    ];
    if (reverse) rows.reverse();
    const o = await load(rows.join("\n"));
    expect(
      [...o.getAxiomsByType("OWLSubClassOfAxiom")].map(
        (a) => a.superClass.kind,
      ),
    ).toEqual(Array(3).fill("OWLObjectSomeValuesFrom"));
    expect(o.getAxiomsByType("OWLEquivalentClassesAxiom").size).toBe(1);
  },
);

test.each([false, true])(
  "keeps a singleton when its alternative depends on that singleton (reverse=%s)",
  async (reverse) => {
    const rows = [
      ":a a rdfs:Datatype .",
      ":q rdfs:domain :a, :b .",
      ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :a ] .",
      ":t owl:onProperty :q; owl:someValuesFrom :b .",
    ];
    if (reverse) rows.reverse();
    const o = await load(`
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    ${rows.join("\n")}`);
    expect(o.getAxiomsByType("OWLDataPropertyDomainAxiom").size).toBe(2);
    expect([...o.getAxiomsByType("OWLSubClassOfAxiom")]).toMatchObject([
      {
        superClass: {
          kind: "OWLDataSomeValuesFrom",
          filler: { iri: { value: "urn:roles:a" } },
        },
      },
    ]);
  },
);

test("does not reproject an already grounded shared alternative for every property", async () => {
  const project = RoleProofIndex.prototype.withoutLocalRules;
  let visits = 0;
  const observer = jest
    .spyOn(RoleProofIndex.prototype, "withoutLocalRules")
    .mockImplementation(function (...args) {
      const roles = project.apply(this, args);
      visits += roles.size;
      return roles;
    });
  const run = async (count) => {
    visits = 0;
    const rows = Array.from(
      { length: count },
      (_, i) => `
      :a${i} a rdfs:Datatype . :q${i} rdfs:domain :a${i} .
      :A${i} rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q${i}; owl:someValuesFrom :a${i} ] .
      :B${i} rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q${i}; owl:someValuesFrom :b ] .`,
    );
    const ontology = await load(`
      :r a owl:ObjectProperty .
      :R rdfs:subClassOf [ a owl:Restriction; owl:onProperty :r; owl:someValuesFrom :b ] .
      ${rows.join("\n")}`);
    expect(ontology.getAxiomCount()).toBe(4 * count + 2);
    expect(ontology.getAxiomsByType("OWLObjectPropertyDomainAxiom").size).toBe(
      count,
    );
    return visits;
  };
  try {
    const small = await run(16);
    expect(small).toBeGreaterThan(16);
    expect(await run(64)).toBeLessThan(5 * small);
  } finally {
    observer.mockRestore();
  }
});

test.each([false, true])(
  "propagates alternating restrictions and ranges with linear work (reverse=%s)",
  async (reverse) => {
    const replace = RoleProofIndex.prototype.replace;
    let visits = 0;
    const observer = jest
      .spyOn(RoleProofIndex.prototype, "replace")
      .mockImplementation(function (rule, inputs, outputs, owner) {
        if (rule.includes("|restriction|")) visits++;
        return replace.call(this, rule, inputs, outputs, owner);
      });
    try {
      for (const count of [16, 64]) {
        const links = Array.from(
          { length: count },
          (_, i) =>
            `:C${i} rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p${i}; owl:someValuesFrom :f${i} ] . :p${i} rdfs:range :f${i + 1} .`,
        );
        if (reverse) links.reverse();
        visits = 0;
        const o = await load(":f0 a owl:Class . " + links.join("\n"));
        expect(o.getAxiomCount()).toBe(2 * count + 1);
        expect(o.getAxiomsByType("OWLObjectPropertyRangeAxiom").size).toBe(
          count,
        );
        expect(
          [...o.getAxiomsByType("OWLSubClassOfAxiom")].map(
            (a) => a.superClass.kind,
          ),
        ).toEqual(Array(count).fill("OWLObjectSomeValuesFrom"));
        expect(visits).toBeGreaterThanOrEqual(count);
        expect(visits).toBeLessThanOrEqual(20 * count);
      }
    } finally {
      observer.mockRestore();
    }
  },
);

test.each([16, 32])(
  "retracts a provisional seed before expanding %i properties by as many fillers",
  async (count) => {
    const terms = (prefix) =>
      Array.from({ length: count }, (_, i) => ":" + prefix + i).join(", ");
    const replace = RoleProofIndex.prototype.replace;
    const live = new WeakMap();
    let peak = 0;
    const observer = jest
      .spyOn(RoleProofIndex.prototype, "replace")
      .mockImplementation(function (rule, inputs, outputs, owner) {
        const changed = replace.call(this, rule, inputs, outputs, owner);
        if (rule.includes("|restriction|")) {
          const selected = live.get(this) ?? new Set();
          live.set(this, selected);
          if (this.uses(rule)) selected.add(rule);
          else selected.delete(rule);
          peak = Math.max(peak, selected.size);
        }
        return changed;
      });
    try {
      // Check the observer with a real, unopposed selection before the
      // conflicting domain makes the following pair dormant.
      await load(`
        owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
        :seed a rdfs:Datatype . :first owl:onProperty :p; owl:someValuesFrom :seed .
      `);
      expect(peak).toBe(1);
      peak = 0;
      const ontology = await load(`
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      :seed a rdfs:Datatype . :first owl:onProperty :p; owl:someValuesFrom :seed .
      :second owl:onProperty :p, ${terms("p")}; owl:someValuesFrom ${terms("f")} .
      :r a owl:ObjectProperty; rdfs:domain :seed .
    `);
      expect(ontology.getAxiomCount()).toBe(2 * count + 8);
      expect(peak).toBe(0);
      const typed = Array.from(
        { length: count },
        (_, i) => ":f" + i + " a rdfs:Datatype .",
      ).join("\n");
      const wide = `:wide owl:onProperty ${terms("p")}; owl:someValuesFrom ${terms("f")} .`;
      const singletonDomains = `:C a owl:Class . :t owl:onProperty :r; owl:someValuesFrom :C . :r rdfs:domain ${terms("f")} .`;
      for (const rows of [
        [typed, wide, singletonDomains],
        [singletonDomains, wide, typed],
        [wide, typed, singletonDomains],
      ]) {
        peak = 0;
        const competing = await load(`
          owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
          ${rows.join("\n")}`);
        expect(competing.getAxiomCount()).toBe(4 * count + 5);
        expect(peak).toBe(1);
      }
      const domains = `:r a owl:ObjectProperty; rdfs:domain ${terms("f")} .`;
      for (const rows of [
        [typed, wide, domains],
        [domains, wide, typed],
        [wide, typed, domains],
      ]) {
        peak = 0;
        const competing = await load(`
          owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
          ${rows.join("\n")}`);
        expect(competing.getAxiomCount()).toBe(4 * count + 3);
        expect(peak).toBe(0);
      }
      peak = 0;
      const inferred = await load(`
        owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
        :seed a rdfs:Datatype . :second owl:onProperty :p, ${terms("p")}; owl:someValuesFrom ${terms("f")} .
        :src a owl:Class; owl:equivalentClass :X .
        :third owl:onProperty :r; owl:someValuesFrom :X . :r rdfs:domain :seed .
        :first owl:onProperty :p; owl:someValuesFrom :seed .
      `);
      expect(inferred.getAxiomCount()).toBe(2 * count + 11);
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThanOrEqual(count + 2);
      const singles = Array.from(
        { length: count },
        (_, i) => `:s${i} owl:onProperty :p${i}; owl:someValuesFrom :seed .`,
      ).join("\n");
      const group = `:wide owl:onProperty ${terms("p")}; owl:someValuesFrom ${terms("f")} .`;
      const conflict =
        ":last owl:onProperty :r, :other; owl:someValuesFrom :C . :r rdfs:domain :seed .";
      for (const order of [
        [singles, group, conflict],
        [conflict, group, singles],
        [group, singles, conflict],
      ]) {
        peak = 0;
        const competing = await load(`
          owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
          :seed a rdfs:Datatype . :C a owl:Class . ${order.join("\n")}
        `);
        expect(competing.getAxiomCount()).toBe(4 * count + 8);
        expect(peak).toBeGreaterThan(0);
        expect(peak).toBeLessThanOrEqual(count + 2);
      }
    } finally {
      observer.mockRestore();
    }
  },
);

test.each(["stable", "echo"])(
  "settles the whole conflicting import component with a %s premise",
  async (kind) => {
    const statements = [
      ...(kind === "stable"
        ? [":d owl:equivalentClass :a .", ":a owl:equivalentClass :b, :d ."]
        : [":b owl:equivalentClass :a .", ":a owl:equivalentClass :b ."]),
      ":Y rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :b ] .",
      ":p rdfs:domain :b .",
    ];
    for (const rows of [statements, [...statements].reverse()]) {
      const closure = await loadPair(
        `
      :root a owl:Ontology; owl:imports :leaf .
      :a a rdfs:Datatype . :q a owl:ObjectProperty .
      :X rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :b ] .
      ${kind === "stable" ? ":q rdfs:range :d ." : ":p rdfs:domain :a ."}
    `,
        ":leaf a owl:Ontology; owl:imports :root . " + rows.join("\n"),
      );
      const all = (type) =>
        closure.flatMap((o) => [...o.getAxiomsByType(type)]);
      expect(all("OWLEquivalentClassesAxiom")).toHaveLength(
        kind === "stable" ? 2 : 1,
      );
      expect(all("OWLDatatypeDefinitionAxiom")).toHaveLength(0);
      expect(all("OWLSubClassOfAxiom").map((a) => a.superClass.kind)).toEqual([
        "OWLObjectSomeValuesFrom",
        "OWLObjectSomeValuesFrom",
      ]);
    }
  },
);

test("keeps local datatype evidence intact when an acyclic import supplies a class range", async () => {
  const [root] = await loadPair(
    `
    :root a owl:Ontology; owl:imports :leaf .
    :a a rdfs:Datatype . :c owl:equivalentClass :a . :a owl:equivalentClass :c .
  `,
    ":leaf a owl:Ontology . :q a owl:ObjectProperty; rdfs:range :c .",
  );
  expect(root.getAxiomsByType("OWLDatatypeDefinitionAxiom").size).toBe(2);
});

test("grounds an imported class premise before replaying a local equivalence chain", async () => {
  const work = async (count) => {
    const chain = Array.from(
      { length: count },
      (_, i) => ":c" + i + " owl:equivalentClass :c" + (i + 1) + " .",
    );
    let checks = 0;
    const signal = new AbortController().signal;
    Object.defineProperty(signal, "aborted", {
      get() {
        checks++;
        return false;
      },
    });
    const closure = await loadPair(
      ":root a owl:Ontology; owl:imports :leaf . " + chain.join("\n"),
      ":leaf a owl:Ontology . :start a owl:Class; owl:equivalentClass :c0 .",
      { signal },
    );
    expect(
      closure.reduce(
        (sum, o) => sum + o.getAxiomsByType("OWLEquivalentClassesAxiom").size,
        0,
      ),
    ).toBe(count + 1);
    return checks;
  };
  const small = await work(32);
  expect(small).toBeGreaterThan(32);
  expect(await work(128)).toBeLessThan(5 * small);
});

test.each([false, true])(
  "reuses explicit datatype evidence in the same scope (range first: %s)",
  async (rangeFirst) => {
    const range = ":q a owl:ObjectProperty; rdfs:range :c .";
    const equivalences =
      ":a a rdfs:Datatype; owl:equivalentClass :c . :c owl:equivalentClass :a .";
    const ontology = await load(
      rangeFirst ? range + equivalences : equivalences + range,
    );
    expect(
      [...ontology.getAxiomsByType("OWLDatatypeDefinitionAxiom")]
        .map((a) => a.datatype.iri.value)
        .sort(),
    ).toEqual(["urn:roles:a", "urn:roles:c"]);
    expect(ontology.getAxiomsByType("OWLEquivalentClassesAxiom").size).toBe(0);
  },
);

test.each([false, true])(
  "uses a resolving singleton restriction before diagnosing a role cycle (reverse: %s)",
  async (reverse) => {
    const rows = [
      ":c a rdfs:Datatype . :r a owl:ObjectProperty; rdfs:range :X .",
      ":q rdfs:domain :c .",
      ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :c ] .",
      ":B rdfs:subClassOf [ a owl:Restriction; owl:onProperty :r; owl:someValuesFrom :c ] .",
      ":Z rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :X ] .",
    ];
    if (reverse) rows.reverse();
    for (let offset = 0; offset < rows.length; offset++) {
      const ontology = await load(
        [...rows.slice(offset), ...rows.slice(0, offset)].join("\n"),
      );
      const restrictions = [...ontology.getAxiomsByType("OWLSubClassOfAxiom")];
      expect(restrictions).toHaveLength(3);
      expect(
        restrictions.every(
          (a) => a.superClass.kind === "OWLObjectSomeValuesFrom",
        ),
      ).toBe(true);
      expect(
        restrictions.map((a) => a.superClass.property.iri.value).sort(),
      ).toEqual(["urn:roles:q", "urn:roles:q", "urn:roles:r"]);
    }
  },
);

test.each([false, true])(
  "diagnoses competing restriction selections without waiting for a deadline (reverse: %s)",
  async (reverse) => {
    const statements = [
      ":c a rdfs:Datatype . :r a owl:ObjectProperty .",
      ":q rdfs:domain :c .",
      ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :c ] .",
      ":B rdfs:subClassOf [ a owl:Restriction; owl:onProperty :r; owl:someValuesFrom :c ] .",
    ];
    if (reverse) statements.reverse();
    const body = statements.join("\n");
    await expect(load(body)).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      reason: "RDF_INCOMPATIBLE_PROPERTY_ROLES",
    });
    // An independent declaration breaks the conflict without losing either
    // restriction. The common filler can legitimately hold both roles.
    for (const [type, expected] of [
      ["DatatypeProperty", "OWLDataSomeValuesFrom"],
      ["ObjectProperty", "OWLObjectSomeValuesFrom"],
    ]) {
      const ontology = await load(body + "\n:q a owl:" + type + " .");
      const restrictions = [...ontology.getAxiomsByType("OWLSubClassOfAxiom")];
      expect(
        restrictions.map(({ superClass }) => superClass.kind).sort(),
      ).toEqual([expected, "OWLObjectSomeValuesFrom"]);
    }
  },
);

test.each([4, 8, 16])(
  "avoids re-exporting unrelated transfers in a %i-document import ring",
  async (count) => {
    const documents = new Map(
      Array.from({ length: count }, (_, index) => {
        const iri = "urn:roles:d" + index;
        return [
          iri,
          new StringDocumentSource(
            `${prefixes}
      :d${index} a owl:Ontology; owl:imports :d${(index + 1) % count} .
      :c${index} a owl:Class; owl:equivalentClass :other${index} .
    `,
            { documentIRI: iri, format: "turtle" },
          ),
        ];
      }),
    );
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: {
        authorize: (iri) => documents.has(iri.value),
        load: (iri) => documents.get(iri.value),
      },
    });
    const original = RoleProofIndex.prototype.importFact;
    const seen = new WeakMap();
    let transfers = 0,
      imports = 0;
    const observed = jest
      .spyOn(RoleProofIndex.prototype, "importFact")
      .mockImplementation(function (evidence, key, reconsider) {
        imports++;
        let scopes = seen.get(this);
        if (!scopes) seen.set(this, (scopes = new Set()));
        // Foreign evidence installs once per interpreter and source scope.
        if (
          !scopes.has(evidence.scope) &&
          this.fact("") !== evidence.scope + "|"
        ) {
          scopes.add(evidence.scope);
          for (const edge of evidence.rules.values())
            if (edge.transfer) transfers++;
        }
        return original.call(this, evidence, key, reconsider);
      });
    try {
      const root = await manager.loadOntologyFromOntologyDocument(
        documents.get("urn:roles:d0"),
        { parsingMode: "preserve" },
      );
      const closure = manager.getImportsClosure(root);
      expect(closure.size).toBe(count);
      for (const ontology of closure)
        expect(ontology.getAxiomsByType("OWLEquivalentClassesAxiom").size).toBe(
          1,
        );
      expect(imports).toBeGreaterThanOrEqual(count * (count - 1));
      expect(imports).toBeLessThanOrEqual(12 * count * count);
      expect(transfers).toBe(0);
    } finally {
      observed.mockRestore();
    }
  },
);

test.each(
  [8, 16, 32].flatMap((count) => [false, true].map((both) => [count, both])),
)(
  "keeps dormant restriction scheduling linear at %i properties and fillers (both roles: %s)",
  async (count, both) => {
    const terms = (name) =>
      Array.from({ length: count }, (_, i) => ":" + name + i).join(", ");
    const original = RoleProofIndex.prototype.replace;
    let scheduled = 0;
    const observed = jest
      .spyOn(RoleProofIndex.prototype, "replace")
      .mockImplementation(function (rule, inputs, outputs, owner) {
        if (rule.includes("|restriction|")) scheduled++;
        return original.call(this, rule, inputs, outputs, owner);
      });
    try {
      const indices = Array.from({ length: count }, (_, i) => i);
      const declarations = indices.map(
        (i) => ":p" + i + " a owl:ObjectProperty, owl:DatatypeProperty .",
      );
      const chain = indices
        .map((i) => ":c" + i + " owl:equivalentClass :c" + (i + 1) + " .")
        .reverse();
      const ontology = await load(`
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      :subject owl:onProperty ${terms("p")}; owl:someValuesFrom ${terms("f")} .
      ${both ? declarations.join("\n") + "\n" + chain.join("\n") + "\n:q a owl:ObjectProperty; rdfs:range :c0 ." : ""}
    `);
      expect(
        ontology.getAxiomsByType("OWLObjectPropertyAssertionAxiom").size,
      ).toBe(2 * count);
      if (both)
        expect(ontology.getAxiomsByType("OWLEquivalentClassesAxiom").size).toBe(
          count,
        );
      expect(scheduled).toBe(0);
    } finally {
      observed.mockRestore();
    }
  },
);

test.each([":q, :p", ":p, :q"])(
  "distinguishes each property premise of a named restriction (%s)",
  async (properties) => {
    const ontology = await load(`
    owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
    :p a owl:DatatypeProperty .
    :subject owl:onProperty ${properties}; owl:someValuesFrom :f .
    :f owl:equivalentClass xsd:string .
  `);
    expect(ontology.getAxiomsByType("OWLDatatypeDefinitionAxiom").size).toBe(1);
  },
);

test.each([false, true])(
  "grounds a preserve-mode datatype diamond through a distinct imported document (%s)",
  async (reverse) => {
    const seed = "urn:roles:seed";
    const imported = new StringDocumentSource(
      `${prefixes}
    <${seed}> a owl:Ontology . :Seed a rdfs:Datatype .`,
      { documentIRI: seed, format: "turtle" },
    );
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: {
        authorize: (iri) => iri.value === seed,
        load: () => imported,
      },
    });
    const rows = [
      ":Seed owl:equivalentClass :Left, :Right .",
      ":Left owl:equivalentClass :Join .",
      ":Right owl:equivalentClass :Join .",
      ":Room a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :label; owl:someValuesFrom :Join ] .",
    ];
    if (reverse) rows.reverse();
    const source = new StringDocumentSource(
      `${prefixes}
    :root a owl:Ontology; owl:imports <${seed}> . ${rows.join("\n")}`,
      { documentIRI: "urn:roles:root", format: "turtle" },
    );
    const ontology = await manager.loadOntologyFromOntologyDocument(source, {
      parsingMode: "preserve",
    });
    const [subclass] = ontology.getAxiomsByType("OWLSubClassOfAxiom");
    expect(subclass).toMatchObject({
      superClass: {
        kind: "OWLDataSomeValuesFrom",
        properties: [{ iri: { value: "urn:roles:label" } }],
        filler: { iri: { value: "urn:roles:Join" } },
      },
    });
    expect(
      ontology.getAxiomsByType("OWLDatatypeDefinitionAxiom"),
    ).toHaveProperty("size", 4);
    expect(manager.getImportsClosure(ontology)).toHaveProperty("size", 2);
  },
);
test.each([false, true])(
  "transfers conditional datatype evidence across three documents (cycle=%s)",
  async (cycle) => {
    const documents = new Map([
      [
        "urn:roles:leaf",
        `:leaf a owl:Ontology ${cycle ? "; owl:imports :root" : ""} . :Seed a rdfs:Datatype; owl:equivalentClass :Left, :Right .`,
      ],
      [
        "urn:roles:middle",
        ":middle a owl:Ontology; owl:imports :leaf . :Left owl:equivalentClass :Join . :Right owl:equivalentClass :Join .",
      ],
    ]);
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: {
        authorize: (iri) => documents.has(iri.value),
        load: (iri) =>
          new StringDocumentSource(prefixes + "\n" + documents.get(iri.value), {
            documentIRI: iri.value,
            format: "turtle",
          }),
      },
    });
    const root = await manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(
        `${prefixes}
      :root a owl:Ontology; owl:imports :middle .
      :Room a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :label; owl:someValuesFrom :Join ] .`,
        { documentIRI: "urn:roles:root", format: "turtle" },
      ),
      { parsingMode: "preserve" },
    );
    const closure = manager.getImportsClosure(root);
    expect(closure.size).toBe(3);
    const [subclass] = root.getAxiomsByType("OWLSubClassOfAxiom");
    expect(subclass.superClass).toMatchObject({
      kind: "OWLDataSomeValuesFrom",
      properties: [{ iri: { value: "urn:roles:label" } }],
      filler: { iri: { value: "urn:roles:Join" } },
    });
    expect(
      [...closure].reduce(
        (n, ontology) =>
          n + ontology.getAxiomsByType("OWLDatatypeDefinitionAxiom").size,
        0,
      ),
    ).toBe(4);
  },
);

test.each(
  [false, true].flatMap((reverse) =>
    [true, false].map((propertyDeclared) => [reverse, propertyDeclared]),
  ),
)(
  "retains independent datatype support across a diamond (reverse=%s, declared property=%s)",
  async (reverse, propertyDeclared) => {
    // The only ground for Join is a declared datatype, by either branch.
    // The restriction therefore selects a data property even without an
    // authored declaration. It may never manufacture that declaration.
    const statements = [
      ":Seed a rdfs:Datatype; owl:equivalentClass :Left, :Right .",
      ":Left owl:equivalentClass :Join .",
      ":Right owl:equivalentClass :Join .",
      ...(propertyDeclared ? [":label a owl:DatatypeProperty ."] : []),
      ":Room a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :label; owl:someValuesFrom :Join ] .",
    ];
    if (reverse) statements.reverse();
    const ontology = await load(statements.join("\n"));
    expect(ontology.getAxioms().size).toBe(propertyDeclared ? 8 : 7);
    const [subclass] = ontology.getAxiomsByType("OWLSubClassOfAxiom");
    expect(subclass).toMatchObject({
      superClass: {
        kind: "OWLDataSomeValuesFrom",
        properties: [{ iri: { value: "urn:roles:label" } }],
        filler: { iri: { value: "urn:roles:Join" } },
      },
    });
    expect(
      ontology.getAxiomsByType("OWLDatatypeDefinitionAxiom"),
    ).toHaveProperty("size", 4);
  },
);
test.each([false, true])(
  "retains every explicit property category (reverse=%s)",
  async (reverse) => {
    const statements = [
      ":p a owl:ObjectProperty .",
      ":p a owl:DatatypeProperty .",
      ":p a owl:AnnotationProperty .",
    ];
    if (reverse) statements.reverse();
    const ontology = await load(statements.join("\n"));
    expect(
      [...ontology.getAxioms()].map((axiom) => axiom.entity.kind).sort(),
    ).toEqual([
      "OWLAnnotationProperty",
      "OWLDataProperty",
      "OWLObjectProperty",
    ]);
    const report = await new OWL2DLProfile().checkOntology(ontology, {
      sourceAssessment: true,
    });
    expect(report.violations).toContainEqual(
      expect.objectContaining({ code: "PROPERTY_CATEGORY_COLLISION" }),
    );
    expect(report.sourceAssessment.status).toBe("invalid");
  },
);
test.each([
  [':i :p "value" .', "OWLDataPropertyAssertionAxiom"],
  [":i :p :j .", "OWLObjectPropertyAssertionAxiom"],
  [
    ':A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:hasValue "value" ] .',
    "OWLDataHasValue",
  ],
  [
    ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:hasValue :i ] .",
    "OWLObjectHasValue",
  ],
  [
    ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom xsd:string ] .",
    "OWLDataSomeValuesFrom",
  ],
  [
    ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :A ] .",
    "OWLObjectSomeValuesFrom",
  ],
  [
    ':A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:minQualifiedCardinality "1"^^xsd:nonNegativeInteger; owl:onClass :A ] .',
    "OWLObjectMinCardinality",
  ],
  [
    ':A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:minQualifiedCardinality "1"^^xsd:nonNegativeInteger; owl:onDataRange xsd:string ] .',
    "OWLDataMinCardinality",
  ],
  [":p rdfs:range :A .", "OWLObjectPropertyRangeAxiom"],
  [":p rdfs:range xsd:string .", "OWLDataPropertyRangeAxiom"],
  [
    ":q a owl:ObjectProperty . :p rdfs:subPropertyOf :q .",
    "OWLSubObjectPropertyOfAxiom",
  ],
  [
    ":q a owl:DatatypeProperty . :p owl:equivalentProperty :q .",
    "OWLEquivalentDataPropertiesAxiom",
  ],
])(
  "uses explicit structural position without discarding competing roles: %s",
  async (body, kind) => {
    const ontology = await load(`${punned} ${body}`);
    const found = new Set();
    const pending = [...ontology.getAxioms()];
    while (pending.length) {
      const value = pending.pop();
      if (!value || typeof value !== "object") continue;
      found.add(value.kind);
      pending.push(...Object.values(value));
    }
    expect(found.has(kind)).toBe(true);
    expect(
      [...ontology.getAxioms()].filter(
        (axiom) =>
          axiom.kind === "OWLDeclarationAxiom" &&
          axiom.entity.iri.value === "urn:roles:p",
      ),
    ).toHaveLength(2);
  },
);
test.each([
  ":p rdfs:domain :A .",
  ":p a owl:FunctionalProperty .",
  ":q a owl:ObjectProperty, owl:DatatypeProperty . :p rdfs:subPropertyOf :q .",
  ":A owl:hasKey (:p) .",
  ':A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:minCardinality "1"^^xsd:nonNegativeInteger ] .',
  ":A rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :Unknown ] .",
  ':p a owl:AnnotationProperty . :i :p "value" .',
])("fails on an unresolved multi-role use: %s", async (body) => {
  await expect(load(`${punned} ${body}`)).rejects.toMatchObject({
    reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
  });
});
test("keeps legacy mode policies distinct", async () => {
  await expect(load(punned, "strict")).rejects.toThrow(
    "conflicting OWL property categories",
  );
  const compatible = await load(`${punned} :i :p "value" .`, "compatible");
  expect(
    [...compatible.getAxioms()].some(
      (axiom) => axiom.kind === "OWLDataPropertyAssertionAxiom",
    ),
  ).toBe(true);
});
test("does not fabricate a declaration from a property characteristic", async () => {
  const ontology = await load(":p a owl:TransitiveProperty .");
  expect([...ontology.getAxioms()].map((axiom) => axiom.kind)).toEqual([
    "OWLTransitiveObjectPropertyAxiom",
  ]);
  const report = await new OWL2DLProfile().checkOntology(ontology, {
    sourceAssessment: true,
  });
  expect(report.status).toBe("invalid");
  expect(report.sourceAssessment.status).toBe("valid");
});
test.each([
  ['"+001"^^xsd:nonNegativeInteger', 1],
  ['"-000"^^xsd:integer', 0],
  ['"3.000"^^xsd:decimal', 3],
  ['"6/3"^^owl:rational', 2],
  ['"9007199254740993"^^xsd:integer', "9007199254740993"],
])("preserves exact NN_INT values from %s", async (literal, cardinality) => {
  const ontology = await load(
    `:A a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:minCardinality ${literal} ] . :p a owl:ObjectProperty .`,
  );
  expect(
    [...ontology.getAxioms()].find(({ kind }) => kind === "OWLSubClassOfAxiom")
      .superClass.cardinality,
  ).toBe(cardinality);
});
test.each([
  '" 3 "^^xsd:integer',
  '"300"^^xsd:byte',
  '"3.0"^^xsd:integer',
  '"3.5"^^xsd:decimal',
  '"-1"^^xsd:integer',
  '"3"^^xsd:float',
  '"3"^^xsd:double',
  '"3"^^xsd:string',
  '"3"@en',
])("refuses invalid NN_INT operands without coercion: %s", async (literal) => {
  await expect(
    load(
      `:A a owl:Class; rdfs:subClassOf [ a owl:Restriction; owl:onProperty :p; owl:minCardinality ${literal} ] . :p a owl:ObjectProperty .`,
    ),
  ).rejects.toThrow("non-negative integer literal");
});
test.each([
  ":A a owl:Class; owl:unionOf (:A :A) .",
  ":A a owl:Class; rdfs:subClassOf [ owl:oneOf () ] .",
  ":A a owl:Class; rdfs:subClassOf [ owl:intersectionOf (:A) ] .",
])("refuses legacy constructor recovery: %s", async (body) => {
  await expect(load(body)).rejects.toThrow();
});

test.each([
  ":p a owl:FunctionalProperty .",
  ":p a rdf:Property, owl:FunctionalProperty .",
  ":A a owl:Class; owl:hasKey (:p) .",
  ':A a owl:Class; rdfs:subClassOf [a owl:Restriction; owl:onProperty :p; owl:minCardinality "1"^^xsd:integer] .',
  ":A a owl:Class; rdfs:subClassOf [a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :Unknown] .",
])(
  "rejects unresolved absent roles instead of defaulting to object: %s",
  async (body) => {
    await expect(load(body)).rejects.toMatchObject({
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
    });
  },
);

test.each([
  ["owl:someValuesFrom xsd:string", "OWLDataSomeValuesFrom"],
  ["owl:allValuesFrom xsd:string", "OWLDataAllValuesFrom"],
  ["owl:someValuesFrom :A", "OWLObjectSomeValuesFrom"],
  [
    'owl:minQualifiedCardinality "1"^^xsd:integer; owl:onDataRange xsd:string',
    "OWLDataMinCardinality",
  ],
  [
    'owl:minQualifiedCardinality "1"^^xsd:integer; owl:onClass :A',
    "OWLObjectMinCardinality",
  ],
])(
  "uses an unambiguous typed position without a redundant declaration: %s",
  async (restriction, kind) => {
    const ontology = await load(
      `:A a owl:Class; rdfs:subClassOf [a owl:Restriction; owl:onProperty :p; ${restriction}] .`,
    );
    expect(
      [...ontology.getAxioms()].find(
        ({ kind }) => kind === "OWLSubClassOfAxiom",
      ).superClass.kind,
    ).toBe(kind);
    const report = await new OWL2DLProfile().checkOntology(ontology, {
      sourceAssessment: true,
    });
    expect(report.violations).toContainEqual(
      expect.objectContaining({ code: "UNDECLARED_ENTITY" }),
    );
    expect(report.sourceAssessment.status).toBe("valid");
  },
);
