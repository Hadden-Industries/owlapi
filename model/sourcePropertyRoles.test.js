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
      .mockImplementation(function (evidence, key) {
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
        return original.call(this, evidence, key);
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

test.each([8, 16, 32])(
  "keeps dormant restriction scheduling linear at %i properties and fillers",
  async (count) => {
    const terms = (name) =>
      Array.from({ length: count }, (_, i) => ":" + name + i).join(", ");
    const original = RoleProofIndex.prototype.replace;
    let scheduled = 0;
    const observed = jest
      .spyOn(RoleProofIndex.prototype, "replace")
      .mockImplementation(function (rule, inputs, outputs) {
        if (rule.includes("|restriction|")) scheduled++;
        return original.call(this, rule, inputs, outputs);
      });
    try {
      const ontology = await load(`
      owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
      :subject owl:onProperty ${terms("p")}; owl:someValuesFrom ${terms("f")} .
    `);
      expect(
        ontology.getAxiomsByType("OWLObjectPropertyAssertionAxiom").size,
      ).toBe(2 * count);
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
