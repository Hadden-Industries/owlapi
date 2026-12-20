import { afterAll, expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

// Keep the public reader inactive outside this module. The handler audit
// records the independent JVM observations and the stricter JS minima.
const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
afterAll(() => jest.unstable_unmockModule(seam));
const {
  OWLDataFactory,
  OWLDocumentFormats,
  OWLManager,
  OWLOntologyLoaderConfiguration,
  StringDocumentSource,
  StringDocumentTarget,
} = await import("../../index.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { createTurtleSyntaxAdapter } =
  await import("../parsing/rdf/n3SyntaxAdapter.js");
const { readSourceArity } = await import("../model/sourceArity.js");
const java = {
  behaviorProfileId: "java-owlapi-5.5.1",
  parsingMode: "compatible",
};
const { TURTLE, RDF_XML } = OWLDocumentFormats;
class Supplied extends OWLDataFactory {}
const owl = "http://www.w3.org/2002/07/owl#";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const aliases =
  "@prefix old: <http://www.w3.org/2006/12/owl11#>. @prefix daml: <http://www.daml.org/2001/03/daml+oil#>. ";
const op = ":p a owl:ObjectProperty . ";
const dp = ":p a owl:DatatypeProperty . ";
const dual =
  ":p a owl:ObjectProperty,owl:DatatypeProperty . :q a owl:ObjectProperty,owl:DatatypeProperty . ";
const complements =
  "_:x a owl:Class; owl:complementOf :C . _:y a owl:Class; owl:complementOf :C . ";
const inverses = "_:x owl:inverseOf :p . _:y owl:inverseOf :p . ";
const reify = (s, p, o) =>
  ` _:r a owl:Axiom; owl:annotatedSource ${s}; owl:annotatedProperty ${p}; owl:annotatedTarget ${o}; rdfs:label "hi" .`;
function relation(pre, s, p, o, label) {
  return pre + `${s} ${p} ${o} .` + (label ? reify(s, p, o) : "");
}
const modes = [false, true];
async function load(
  text,
  { format = TURTLE, supplied = false, ...options } = {},
) {
  const manager = OWLManager.createOWLOntologyManager({
    ...java,
    ...(supplied && { dataFactory: new Supplied(java) }),
  });
  const ontology = await manager.loadOntologyFromOntologyDocument(
    new StringDocumentSource(text, { format }),
    { ...java, ...options },
  );
  expect(
    manager
      .getOntologyFormat(ontology)
      .getOntologyLoaderMetaData()
      .getUnparsedTriples(),
  ).toEqual([]);
  const axioms = [...ontology.getAxioms()];
  return {
    manager,
    ontology,
    axioms,
    tuples: axioms.map((a) => a.toStructuralTuple()),
  };
}
async function roundTrip({ manager, ontology, tuples }) {
  for (const format of [TURTLE, RDF_XML]) {
    const target = new StringDocumentTarget();
    await manager.saveOntology(ontology, format, target);
    const restored = await load(target.toString(), { format });
    expect(restored.tuples).toHaveLength(tuples.length);
    expect(restored.tuples).toEqual(expect.arrayContaining(tuples));
  }
}
const iri = (id) => ["IRI", "urn:roles:" + id];
const entity = (kind, id) => ["OWL" + kind, iri(id)];
const labelTuple = [
  "OWLAnnotation",
  [
    "OWLAnnotationProperty",
    ["IRI", "http://www.w3.org/2000/01/rdf-schema#label"],
  ],
  [
    "OWLLiteral",
    "hi",
    "",
    ["OWLDatatype", ["IRI", "http://www.w3.org/2001/XMLSchema#string"]],
  ],
  [],
];
const cls = entity("Class", "C");
const prop = entity("ObjectProperty", "p");
const data = entity("DataProperty", "p");
const individual = entity("NamedIndividual", "s");
const complement = ["OWLObjectComplementOf", cls];
const inverse = ["OWLObjectInverseOf", prop];

test.each([
  ["Thing", "intersectionOf"],
  ["Nothing", "oneOf"],
])(
  "the supplied factory refusal for owl:%s names owl:%s",
  async (name, field) => {
    for (const predicate of ["owl:", "old:"]) {
      const text = prefixes + aliases + `owl:${name} ${predicate}${field} () .`;
      await expect(load(text, { supplied: true })).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate: owl + field,
        observed: 1,
      });
    }
  },
);

test.each([
  [
    "EquivalentClasses",
    ":C a owl:Class . ",
    ":C",
    "owl:equivalentClass",
    ":C",
    cls,
  ],
  [
    "EquivalentClasses",
    aliases + ":C a old:Class . ",
    ":C",
    "old:equivalentClass",
    ":C",
    cls,
  ],
  [
    "EquivalentClasses",
    complements,
    "_:x",
    "owl:equivalentClass",
    "_:y",
    complement,
  ],
  [
    "EquivalentObjectProperties",
    op,
    ":p",
    "owl:equivalentProperty",
    ":p",
    prop,
  ],
  [
    "EquivalentObjectProperties",
    aliases + ":p a daml:ObjectProperty . ",
    ":p",
    "daml:samePropertyAs",
    ":p",
    prop,
  ],
  [
    "EquivalentObjectProperties",
    inverses,
    "_:x",
    "owl:equivalentProperty",
    "_:y",
    inverse,
  ],
  ["EquivalentDataProperties", dp, ":p", "owl:equivalentProperty", ":p", data],
  ["SameIndividual", "", ":s", "owl:sameAs", ":s", individual],
  ["DifferentIndividuals", "", ":s", "owl:differentFrom", ":s", individual],
])(
  "%s normalizes the actual pair from %s%s %s %s",
  async (kind, pre, s, p, o, value) => {
    for (const label of modes) {
      const text = prefixes + relation(pre, s, p, o, label);
      const result = await load(text);
      const type = "OWL" + kind + "Axiom";
      const expected = [[type, [value], label ? [labelTuple] : []]];
      if (pre && s.startsWith(":"))
        expected.push(["OWLDeclarationAxiom", value, []]);
      expect(result.tuples).toHaveLength(expected.length);
      expect(result.tuples).toEqual(expect.arrayContaining(expected));
      const actual = result.axioms.find(
        (a) => a.toStructuralTuple()[0] === type,
      );
      expect(readSourceArity(actual)).toMatchObject({
        originalCount: 2,
        minimum: 2,
      });
      await roundTrip(result);
      const field =
        kind === "EquivalentClasses"
          ? "equivalentClass"
          : kind.startsWith("Equivalent")
            ? "equivalentProperty"
            : p.split(":")[1];
      await expect(load(text, { supplied: true })).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate: owl + field,
        observed: 1,
      });
    }
  },
);

test.each([
  ["disjointWith", "", ":C", ":C"],
  ["disjointWith", complements, "_:x", "_:y"],
  ["propertyDisjointWith", op, ":p", ":p"],
  ["propertyDisjointWith", dp, ":p", ":p"],
  ["propertyDisjointWith", inverses, "_:x", "_:y"],
  ["disjointUnionOf", "_:h rdf:first :C; rdf:rest (:C) . ", ":A", "_:h"],
  [
    "disjointUnionOf",
    complements + "_:h rdf:first _:x; rdf:rest (_:y) . ",
    ":A",
    "_:h",
  ],
])("%s refuses a collapsed pair from %s%s and %s", async (field, pre, s, o) => {
  for (const label of modes)
    for (const supplied of modes)
      await expect(
        load(prefixes + relation(pre, s, "owl:" + field, o, label), {
          supplied,
        }),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate: owl + field,
        observed: 1,
      });
});
test.each([
  ["AllDifferent", "", ":s :s"],
  ["AllDisjointClasses", "", ":C :C"],
  ["AllDisjointClasses", complements, "_:x _:y"],
  ["AllDisjointProperties", op, ":p :p"],
  ["AllDisjointProperties", dp, ":p :p"],
  ["AllDisjointProperties", inverses, "_:x _:y"],
])("%s preserves its list minimum for %s%s", async (kind, pre, items) => {
  for (const label of modes)
    for (const supplied of modes) {
      const text =
        prefixes +
        pre +
        `[] a owl:${kind}; owl:members (${items})` +
        (label ? ';rdfs:label "hi"' : "") +
        " .";
      await expect(load(text, { supplied })).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate: owl + "members",
        observed: 1,
      });
    }
});

test.each([
  ["hasKey", ["OWLHasKeyAxiom", cls, [], [data]]],
  [
    "oneOf",
    [
      "OWLEquivalentClassesAxiom",
      [cls, ["OWLObjectOneOf", [entity("NamedIndividual", "p")]]],
    ],
  ],
  [
    "propertyChainAxiom",
    ["OWLSubPropertyChainOfAxiom", [prop, prop], entity("ObjectProperty", "C")],
  ],
])(
  "owl:%s charges both physical members before normalization",
  async (field, body) => {
    for (const label of modes)
      for (const supplied of modes) {
        const text =
          prefixes +
          relation(
            "_:h rdf:first :p; rdf:rest (:p) . ",
            ":C",
            "owl:" + field,
            "_:h",
            label,
          );
        for (const loadAnnotationAxioms of modes) {
          const read = await load(text, {
            supplied,
            loadAnnotationAxioms,
            maxAxioms: 1,
            maxRdfListLength: 2,
          });
          expect(read.tuples).toEqual([
            [...body, label && field !== "oneOf" ? [labelTuple] : []],
          ]);
          if (!supplied && loadAnnotationAxioms) await roundTrip(read);
        }
        for (const [resource, limit] of [
          ["maxAxioms", 0],
          ["maxRdfListLength", 1],
        ])
          await expect(
            load(text, { supplied, [resource]: limit }),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource,
            limit,
            ...(resource === "maxRdfListLength" && { observed: 2 }),
          });
      }
  },
);

test.each([
  ["SubClassOf", "", ":C", "rdfs:subClassOf", ":C", [cls, cls]],
  [
    "SubClassOf",
    complements,
    "_:x",
    "rdfs:subClassOf",
    "_:y",
    [complement, complement],
  ],
  ["SubObjectPropertyOf", op, ":p", "rdfs:subPropertyOf", ":p", [prop, prop]],
  [
    "SubObjectPropertyOf",
    inverses,
    "_:x",
    "rdfs:subPropertyOf",
    "_:y",
    [inverse, inverse],
  ],
  ["SubDataPropertyOf", dp, ":p", "rdfs:subPropertyOf", ":p", [data, data]],
  [
    "SubAnnotationPropertyOf",
    ":p a owl:AnnotationProperty . ",
    ":p",
    "rdfs:subPropertyOf",
    ":p",
    Array(2).fill(entity("AnnotationProperty", "p")),
  ],
  ["InverseObjectProperties", op, ":p", "owl:inverseOf", ":p", [[prop, prop]]],
  [
    "DatatypeDefinition",
    ":d a rdfs:Datatype . ",
    ":d",
    "owl:equivalentClass",
    ":d",
    Array(2).fill(entity("Datatype", "d")),
  ],
  [
    "ObjectPropertyAssertion",
    op,
    ":s",
    ":p",
    ":s",
    [prop, individual, individual],
  ],
  [
    "ClassAssertion",
    "",
    ":s",
    "rdf:type",
    ":s",
    [entity("Class", "s"), individual],
  ],
])(
  "%s keeps both positions of %s%s %s %s",
  async (kind, pre, s, p, o, fields) => {
    for (const label of modes)
      for (const supplied of modes) {
        const result = await load(prefixes + relation(pre, s, p, o, label), {
          supplied,
        });
        expect(
          result.tuples.filter((a) => a[0] !== "OWLDeclarationAxiom"),
        ).toEqual([
          [
            "OWL" + kind + "Axiom",
            ...fields,
            label && p !== "owl:inverseOf" ? [labelTuple] : [],
          ],
        ]);
      }
  },
);

const xsdString = [
  "OWLDatatype",
  ["IRI", "http://www.w3.org/2001/XMLSchema#string"],
];
const dataComplement = ["OWLDataComplementOf", xsdString];
const dataNode = "[a rdfs:Datatype;owl:datatypeComplementOf xsd:string]";
test.each(["unionOf", "intersectionOf"])(
  "owl:%s keeps an equal-operand Boolean wrapper",
  async (field) => {
    const suffix = field === "unionOf" ? "UnionOf" : "IntersectionOf";
    for (const label of modes)
      for (const [pre, left, right, member] of [
        ["", ":C", ":C", cls],
        [complements, "_:x", "_:y", complement],
      ]) {
        const text =
          prefixes +
          relation(
            pre + `_:h rdf:first ${left}; rdf:rest (${right}) . `,
            ":C",
            "owl:" + field,
            "_:h",
            label,
          );
        const result = await load(text);
        expect(result.tuples).toEqual([
          [
            "OWLEquivalentClassesAxiom",
            [cls, ["OWLObject" + suffix, [member]]],
            [],
          ],
        ]);
        await roundTrip(result);
        const supplied = await load(text, { supplied: true });
        expect(supplied.tuples).toEqual(result.tuples);
      }
    for (const [item, member] of [
      ["xsd:string", xsdString],
      [dataNode, dataComplement],
    ]) {
      const text =
        prefixes +
        dp +
        `:p rdfs:range [a rdfs:Datatype;owl:${field} (${item} ${item})] .`;
      const result = await load(text);
      expect(result.tuples).toContainEqual([
        "OWLDataPropertyRangeAxiom",
        data,
        ["OWLData" + suffix, [member]],
        [],
      ]);
      await roundTrip(result);
      await expect(load(text, { supplied: true })).rejects.toMatchObject({
        code: "UNSUPPORTED_CONSTRUCT",
        construct: owl + field,
      });
    }
  },
);

const ap = ":p a owl:AnnotationProperty . ";
const keyHead = "_:h rdf:first :p; rdf:rest (:p) . ";
const inverseHead =
  "_:h rdf:first _:inv; rdf:rest (:q) . _:inv owl:inverseOf :p . ";
const namedHead = "_:h rdf:first :p; rdf:rest (:q) . ";
const labelledChain =
  ':chain owl:propertyChainAxiom _:h .  _:a0 a owl:Axiom;owl:annotatedSource :chain;owl:annotatedProperty owl:propertyChainAxiom;owl:annotatedTarget _:h;rdfs:label "hi" . ';
const borrowedKey = " :C owl:hasKey _:h .";
const second = entity("ObjectProperty", "q");
// A successful translation for one reader cannot waive the next reader's
// checks on the physical list. In particular a modern chain rejects literals.
const disjointOwner = "[] a owl:AllDisjointProperties; owl:members _:h . ";
const labelledKeyOwner =
  ' :q a owl:ObjectProperty . :C owl:hasKey _:h .  _:a a owl:Axiom; owl:annotatedSource :C;owl:annotatedProperty owl:hasKey;owl:annotatedTarget _:h;rdfs:label "hi" . ';
const chainOwner = ":z owl:propertyChainAxiom _:h .";
const chainHead = op + '_:h rdf:first :p; rdf:rest ("wrong" :q) . ';
const oldPrefix = "@prefix old: <http://www.w3.org/2006/12/owl11#>. ";
const keyWithHeads = (heads) =>
  oldPrefix +
  `:C owl:hasKey ${heads} .  _:a a owl:Axiom; owl:annotatedSource :C;owl:annotatedProperty owl:hasKey;owl:annotatedTarget rdf:nil;rdfs:label "hi" . `;
const eagerHead =
  ':q a owl:ObjectProperty . _:h rdf:first "x"; rdf:rest rdf:nil . _:s owl:oneOf _:h;owl:onProperty :q;owl:allValuesFrom :A . ';
const eagerRead = (field, link = "") =>
  eagerHead + link + `:C owl:${field} _:h .`;
const labelledEmpty = [["OWLHasKeyAxiom", cls, [], [], [labelTuple]]];
const declareQ = ["OWLDeclarationAxiom", second, []];

async function directList(text, options) {
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    ...options,
  });
  const parsed = await createTurtleSyntaxAdapter().parse(
    new StringDocumentSource(text, { format: TURTLE }),
    configuration,
  );
  try {
    const { ontology, context } = await new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory(java),
    }).translate(parsed.dataset, { configuration });
    expect(context.loaderMetaData.getUnparsedTriples()).toEqual([]);
    const axioms = [...ontology.getAxioms()];
    return {
      axioms,
      tuples: axioms.map((a) => a.toStructuralTuple()),
    };
  } finally {
    parsed.dataset.release();
  }
}
// Literal list cells are omitted from this typed union. Their physical
// count belongs to each selected filler even when the restrictions compare equal.
const arityPrefix = prefixes + dp + ":C a owl:Class . ";
const arityDeclarations = [
  ["OWLDeclarationAxiom", data, []],
  ["OWLDeclarationAxiom", cls, []],
];
const someString = [
  "OWLDataSomeValuesFrom",
  [data],
  ["OWLDataUnionOf", [xsdString]],
];
const restrictionWithArity = (id, count) =>
  `_:x${id} a owl:Restriction;owl:onProperty :p;owl:someValuesFrom [a rdfs:Datatype;owl:unionOf (xsd:string "skip" ${count === 3 ? '"skip"' : ""})] . `;
const labelledRestriction = (kind, id, count, label = id) =>
  restrictionWithArity(id, count) +
  (kind === "EquivalentClasses"
    ? `:C owl:equivalentClass _:x${id} . _:r${id} a owl:Axiom;owl:annotatedSource :C; owl:annotatedProperty owl:equivalentClass;owl:annotatedTarget _:x${id}; rdfs:label "${label}" . `
    : `[] a owl:AllDisjointClasses; owl:members (:C _:x${id}); rdfs:label "${label}" . `);
const labelledTuple = (kind, label) => [
  "OWL" + kind + "Axiom",
  [cls, someString],
  [["OWLAnnotation", labelTuple[1], ["OWLLiteral", label, "", xsdString], []]],
];
async function checkArityModel(read, text, values, loadAnnotationAxioms) {
  const expected = [...arityDeclarations, ...values];
  const result = await read(text, {
    maxAxioms: expected.length,
    loadAnnotationAxioms,
  });
  expect(result.tuples).toHaveLength(expected.length);
  expect(result.tuples).toEqual(expect.arrayContaining(expected));
  await expect(
    read(text, { maxAxioms: expected.length - 1, loadAnnotationAxioms }),
  ).rejects.toMatchObject({
    code: "RESOURCE_LIMIT_EXCEEDED",
    resource: "maxAxioms",
    limit: expected.length - 1,
  });
  return result.axioms.filter((a) => a.classExpressions);
}
for (const read of [directList, load]) {
  for (const kind of ["EquivalentClasses", "DisjointClasses"]) {
    test.each([
      ["alone a", { a: 2 }],
      ["alone b", { b: 3 }],
      ["a then b", { a: 2, b: 3 }],
      ["b then a", { b: 3, a: 2 }],
      ["same provenance", { a: 2, b: 2 }],
    ])(
      read.name + " " + kind + " keeps labelled source arity %s",
      async (_, counts) => {
        const text =
          arityPrefix +
          Object.entries(counts)
            .map(([id, count]) => labelledRestriction(kind, id, count))
            .join("");
        const expected = Object.keys(counts).map((id) =>
          labelledTuple(kind, id),
        );
        for (const loadAnnotationAxioms of modes) {
          const relations = await checkArityModel(
            read,
            text,
            expected,
            loadAnnotationAxioms,
          );
          const fillers = relations.map((axiom) => {
            const label = axiom.annotations[0].value.lexicalForm;
            const filler = axiom.classExpressions[1].filler;
            expect(readSourceArity(filler)).toEqual({
              field: "operands",
              minimum: 2,
              originalCount: counts[label],
            });
            return filler;
          });
          if (fillers.length === 2) {
            expect(fillers[0].equals(fillers[1])).toBe(true);
            if (counts.a === counts.b) expect(fillers[0]).toBe(fillers[1]);
          }
        }
      },
    );
    test(
      read.name +
        " " +
        kind +
        " counts equal labelled bodies with different source arities once",
      async () => {
        const text =
          arityPrefix +
          labelledRestriction(kind, "a", 2) +
          labelledRestriction(kind, "b", 3, "a");
        await checkArityModel(read, text, [labelledTuple(kind, "a")], true);
      },
    );
  }
  test(
    read.name + " distinct source arities still give one logical operand",
    async () => {
      const text =
        arityPrefix +
        restrictionWithArity("a", 2) +
        restrictionWithArity("b", 3);
      await checkArityModel(
        read,
        text + "_:xa owl:equivalentClass _:xb .",
        [["OWLEquivalentClassesAxiom", [someString], []]],
        true,
      );
      await expect(
        read(text + "_:xa owl:disjointWith _:xb .", {}),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate: owl + "disjointWith",
        observed: 1,
      });
    },
  );
}
const listSource =
  prefixes +
  "@prefix daml: <http://www.daml.org/2001/03/daml+oil#>. " +
  oldPrefix;
const listOwner = (field, target, id = "a", label = "hi") =>
  ` _:${id} a owl:Axiom;owl:annotatedSource :C;owl:annotatedProperty owl:${field};owl:annotatedTarget ${target};rdfs:label "${label}" . `;
for (const read of [directList, load]) {
  test.each(["unionOf", "intersectionOf", "hasKey", "oneOf"])(
    read.name +
      " checks both authored owl:%s heads before quota or target interpretation",
    async (field) => {
      for (const heads of ["old:nil, rdf:nil", "rdf:nil, old:nil"])
        for (const target of ["rdf:nil", "old:nil"]) {
          const text =
            listSource +
            `:C owl:${field} ${heads} . ` +
            listOwner(field, target);
          for (const collectWarnings of modes)
            for (const maxAxioms of [0, 5])
              await expect(
                read(text, { collectWarnings, maxAxioms }),
              ).rejects.toMatchObject({
                code: "OWL_SYNTAX_ERROR",
                predicate: owl + field,
                observed: 2,
              });
        }
    },
  );
  test.each(["unionOf", "intersectionOf", "hasKey", "oneOf"])(
    read.name + " retains single and exactly repeated owl:%s heads",
    async (field) => {
      const emptyClass = [
        "OWLClass",
        ["IRI", owl + (field === "intersectionOf" ? "Thing" : "Nothing")],
      ];
      const expected =
        field === "hasKey"
          ? labelledEmpty
          : [["OWLEquivalentClassesAxiom", [emptyClass, cls], []]];
      for (const heads of ["rdf:nil", "rdf:nil, rdf:nil"]) {
        const text =
          listSource +
          `:C owl:${field} ${heads} . ` +
          listOwner(field, "rdf:nil");
        const result = await read(text, { maxAxioms: 1 });
        expect(result.tuples).toEqual(expected);
        await expect(read(text, { maxAxioms: 0 })).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAxioms",
          limit: 0,
        });
      }
    },
  );
  test(
    read.name +
      " keeps a second key redispatch distinct from an unrelated owner or other physical head",
    async () => {
      const text =
        listSource +
        ":D owl:hasKey rdf:nil . :C owl:hasKey rdf:nil, _:h . _:h rdf:first :p; rdf:rest rdf:nil . " +
        listOwner("hasKey", "rdf:nil") +
        listOwner("hasKey", "rdf:nil", "b", "second");
      const result = await read(text, { maxAxioms: 4 });
      const secondLabel = [...labelTuple];
      secondLabel[2] = ["OWLLiteral", "second", "", xsdString];
      expect(result.tuples).toHaveLength(4);
      expect(result.tuples).toEqual(
        expect.arrayContaining([
          labelledEmpty[0],
          ["OWLHasKeyAxiom", cls, [], [], [secondLabel]],
          ["OWLHasKeyAxiom", cls, [], [data], []],
          ["OWLHasKeyAxiom", entity("Class", "D"), [], [], []],
        ]),
      );
    },
  );
}

test.each([
  ["chain alone", chainHead + chainOwner, null],
  ["after disjoint properties", chainHead + disjointOwner + chainOwner, null],
  ["after reified key", chainHead + labelledKeyOwner + chainOwner, null],
  ["alias first", keyWithHeads("old:nil, rdf:nil"), owl + "hasKey"],
  ["alias last", keyWithHeads("rdf:nil, old:nil"), owl + "hasKey"],
  ...["hasKey", "oneOf"].flatMap((field) => [
    [
      field + " after extra first",
      eagerRead(field, "_:h rdf:first :Bad . "),
      rdf + "first",
    ],
    [
      field + " after extra rest",
      eagerRead(field, "_:h rdf:rest :end . "),
      rdf + "rest",
    ],
  ]),
])("physical list checks refuse %s", async (_, body, predicate) => {
  for (const collectWarnings of modes)
    for (const loadAnnotationAxioms of modes)
      await expect(
        load(prefixes + body, { collectWarnings, loadAnnotationAxioms }),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        ...(predicate && { predicate, observed: 2 }),
      });
});
test.each([
  [
    "shared properties",
    op + namedHead + disjointOwner + chainOwner,
    [
      ["OWLDeclarationAxiom", prop, []],
      ["OWLDisjointObjectPropertiesAxiom", [prop, second], []],
      [
        "OWLSubPropertyChainOfAxiom",
        [prop, second],
        entity("ObjectProperty", "z"),
        [],
      ],
    ],
  ],
  ["single nil", keyWithHeads("rdf:nil"), labelledEmpty],
  ["repeated nil", keyWithHeads("rdf:nil, rdf:nil"), labelledEmpty],
  [
    "empty key",
    eagerRead("hasKey"),
    [declareQ, ["OWLHasKeyAxiom", cls, [], [], []]],
  ],
  [
    "empty enumeration",
    eagerRead("oneOf"),
    [
      declareQ,
      ["OWLEquivalentClassesAxiom", [cls, ["OWLObjectOneOf", []]], []],
    ],
  ],
])("physical list checks retain %s", async (_, body, expected) => {
  for (const collectWarnings of modes)
    for (const loadAnnotationAxioms of modes) {
      const result = await load(prefixes + body, {
        collectWarnings,
        loadAnnotationAxioms,
      });
      expect(result.tuples).toHaveLength(expected.length);
      expect(result.tuples).toEqual(expect.arrayContaining(expected));
    }
});

test.each([
  ["chain alone", inverseHead, "", inverse],
  ["inverse", inverseHead, borrowedKey, inverse],
  ["named", namedHead, borrowedKey, prop],
])(
  "key acquisition shares validated chain members — %s",
  async (_, head, key, first) => {
    const text = prefixes + head + labelledChain + key;
    const depth = first === inverse ? 2 : 1;
    for (const loadAnnotationAxioms of modes) {
      const result = await load(text, {
        loadAnnotationAxioms,
        maxExpressionDepth: depth,
        maxRdfListLength: 2,
        maxAxioms: key ? 2 : 1,
      });
      const expected = [
        [
          "OWLSubPropertyChainOfAxiom",
          [first, second],
          entity("ObjectProperty", "chain"),
          [labelTuple],
        ],
      ];
      if (key) {
        // The key is a set. Only the chain prescribes member order.
        expected.push([
          "OWLHasKeyAxiom",
          cls,
          expect.arrayContaining([first, second]),
          [],
          [],
        ]);
        const chain = result.axioms.find((a) => a.chain);
        const admitted = result.axioms.find((a) => a.objectProperties);
        expect(admitted.objectProperties).toHaveLength(2);
        for (const member of chain.chain)
          expect(admitted.objectProperties).toContain(member);
      }
      expect(result.tuples).toHaveLength(expected.length);
      expect(result.tuples).toEqual(expect.arrayContaining(expected));
    }
    for (const [resource, limit] of [
      ["maxExpressionDepth", depth - 1],
      ["maxRdfListLength", 1],
    ])
      await expect(load(text, { [resource]: limit })).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource,
        limit,
        observed: limit + 1,
      });
  },
);

test("a fresh key uses the blank's callback IRI and leaves its inverse for the later axiom", async () => {
  const result = await load(prefixes + inverseHead + borrowedKey);
  expect(result.tuples).toHaveLength(2);
  expect(result.tuples).toEqual(
    expect.arrayContaining([
      [
        "OWLHasKeyAxiom",
        cls,
        [["OWLObjectProperty", ["IRI", "_:genid-nodeid-_:inv"]]],
        [entity("DataProperty", "q")],
        [],
      ],
      ["OWLInverseObjectPropertiesAxiom", [inverse, prop], []],
    ]),
  );
});

test.each(modes)(
  "an admitted key alone changes residual significance (key %s)",
  async (key) => {
    const text =
      prefixes + ":x rdf:value :v ." + (key ? " :C owl:hasKey (:x) ." : "");
    for (const collectWarnings of modes) {
      const manager = OWLManager.createOWLOntologyManager(java);
      const { ontology, documents } =
        await manager.loadOntologyGraphFromOntologyDocument(
          new StringDocumentSource(text, { format: TURTLE }),
          { ...java, collectWarnings },
        );
      expect(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
      ).toEqual(
        key
          ? [["OWLHasKeyAxiom", cls, [], [entity("DataProperty", "x")], []]]
          : [],
      );
      const term = (value) => ({ termType: "NamedNode", value });
      const quad = {
        subject: term("urn:roles:x"),
        predicate: term(rdf + "value"),
        object: term("urn:roles:v"),
      };
      expect(
        manager
          .getOntologyFormat(ontology)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples(),
      ).toEqual([quad]);
      expect(documents[0].context.diagnostics).toEqual([
        expect.objectContaining({ code: "RDF_DATASET_GRAPHS_MERGED" }),
        ...(collectWarnings
          ? [
              expect.objectContaining({
                code: key
                  ? "RDF_UNCONSUMED_OWL_TRIPLE"
                  : "RDF_UNCONSUMED_TRIPLE",
                quad: expect.objectContaining(quad),
              }),
            ]
          : []),
      ]);
    }
  },
);
test.each([
  ["sameAs", "OWLSameIndividualAxiom"],
  ["differentFrom", "OWLDifferentIndividualsAxiom"],
])(
  "owl:%s retains one anonymous individual through either writer",
  async (field, kind) => {
    for (const label of modes) {
      const text = prefixes + relation("", "_:x", "owl:" + field, "_:x", label);
      const result = await load(text);
      // Each read has a fresh document scope. Only one anonymous individual
      // occurs in this entire model and the complete annotation is ground.
      const model = [
        [
          kind,
          [["OWLAnonymousIndividual", expect.any(String), expect.any(String)]],
          label ? [labelTuple] : [],
        ],
      ];
      expect(result.tuples).toEqual(model);
      for (const format of [TURTLE, RDF_XML]) {
        const target = new StringDocumentTarget();
        await result.manager.saveOntology(result.ontology, format, target);
        expect((await load(target.toString(), { format })).tuples).toEqual(
          model,
        );
      }
      await expect(load(text, { supplied: true })).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate: owl + field,
        observed: 1,
      });
    }
  },
);
test.each([
  [
    dp + ':p rdfs:range [a rdfs:Datatype;owl:oneOf ("x" "x")] .',
    [
      "OWLDataPropertyRangeAxiom",
      data,
      ["OWLDataOneOf", [["OWLLiteral", "x", "", xsdString]]],
      [],
    ],
  ],
  [
    ":s a [a owl:Class; owl:oneOf (:x :x)] .",
    [
      "OWLClassAssertionAxiom",
      ["OWLObjectOneOf", [entity("NamedIndividual", "x")]],
      individual,
      [],
    ],
  ],
])(
  "a repeated enumeration member is retained once in %s",
  async (body, expected) => {
    for (const supplied of modes) {
      const result = await load(prefixes + body, { supplied });
      expect(
        result.tuples.filter((a) => a[0] !== "OWLDeclarationAxiom"),
      ).toEqual([expected]);
      if (!supplied) await roundTrip(result);
    }
  },
);

// Java's functional renderer omits annotation properties. The released
// getPropertyExpressions() nevertheless returns p in all three documents.
test.each([
  [":C owl:hasKey (:p) ."],
  [":q a owl:ObjectProperty . :C owl:hasKey (:p :q) ."],
  [relation(keyHead, ":C", "owl:hasKey", "_:h", true)],
])(
  "an annotation-only key member cannot silently disappear from %s",
  async (body) => {
    for (const supplied of modes)
      for (const loadAnnotationAxioms of modes)
        await expect(
          load(prefixes + ap + body, { supplied, loadAnnotationAxioms }),
        ).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          predicate: owl + "hasKey",
          object: "urn:roles:p",
        });
  },
);
test.each([
  [dual, [prop], []],
  [ap + op, [prop], []],
  [ap + dp, [], [data]],
])("a logical key role remains usable for %s", async (pre, objects, values) => {
  for (const supplied of modes)
    for (const label of modes) {
      const result = await load(
        prefixes + relation(pre + keyHead, ":C", "owl:hasKey", "_:h", label),
        { supplied },
      );
      expect(
        result.tuples.filter((a) => a[0] !== "OWLDeclarationAxiom"),
      ).toEqual([
        ["OWLHasKeyAxiom", cls, objects, values, label ? [labelTuple] : []],
      ]);
    }
});
test.each([
  [":C owl:hasKey rdf:nil .", ["OWLHasKeyAxiom", cls, [], [], []]],
  [
    ':C owl:hasKey ("foo" :q) .',
    ["OWLHasKeyAxiom", cls, [], [entity("DataProperty", "q")], []],
  ],
  [
    ':C owl:oneOf ("foo" :q) .',
    [
      "OWLEquivalentClassesAxiom",
      [cls, ["OWLObjectOneOf", [entity("NamedIndividual", "q")]]],
      [],
    ],
  ],
])("only applicable members survive in %s", async (body, expected) => {
  for (const supplied of modes)
    expect((await load(prefixes + body, { supplied })).tuples).toEqual([
      expected,
    ]);
});

test.each(["onClass", "onDataRange"])(
  "a reified owl:%s names the target independently of the current slot",
  async (field) => {
    const p = "owl:" + field;
    const text =
      prefixes +
      p +
      " a owl:ObjectProperty, owl:DatatypeProperty . :s " +
      p +
      " :a, :b ." +
      reify(":s", p, ":a");
    for (const loadAnnotationAxioms of modes) {
      const result = await load(text, { loadAnnotationAxioms });
      expect(result.tuples).toHaveLength(3);
      expect(result.tuples).toContainEqual([
        "OWLObjectPropertyAssertionAxiom",
        ["OWLObjectProperty", ["IRI", owl + field]],
        individual,
        entity("NamedIndividual", "a"),
        [labelTuple],
      ]);
    }
  },
);

test.each([
  [
    "rdf:subject",
    '_:a a owl:Axiom; rdf:subject daml:Thing,owl:Thing; rdf:predicate rdfs:subClassOf; rdf:object :D; rdfs:label "hi" .',
    rdf + "subject",
  ],
  [
    "owl:sourceIndividual",
    "[] a owl:NegativePropertyAssertion; owl:sourceIndividual owl:Thing,daml:Thing; owl:assertionProperty :p;owl:targetIndividual :o .",
    owl + "sourceIndividual",
  ],
])(
  "%s requires one authored source before alias collapse",
  async (_, body, predicate) => {
    for (const loadAnnotationAxioms of modes)
      await expect(
        load(prefixes + aliases + body, { loadAnnotationAxioms }),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate,
        observed: 2,
      });
  },
);

for (const nested of modes) {
  const base = ":C rdfs:subClassOf :D . ";
  const pre = nested
    ? base + reify(":C", "rdfs:subClassOf", ":D") + " _:n a owl:Annotation; "
    : base + "_:r a owl:Axiom; ";
  const source = nested ? "_:r" : ":C";
  const property = nested ? "rdfs:label" : "rdfs:subClassOf";
  const target = nested ? '"hi"' : ":D";
  const fields = {
    annotatedSource: source,
    annotatedProperty: property,
    annotatedTarget: target,
  };
  test.each([
    ["annotatedSource", source + ", :other", 2],
    ["annotatedProperty", "", 0],
    ["annotatedProperty", property + ", :other", 2],
    ["annotatedTarget", "", 0],
    ["annotatedTarget", target + (nested ? ', "other"' : ", :other"), 2],
  ])(
    (nested ? "nested" : "ordinary") + " %s with %s fails before redispatch",
    async (field, value, observed) => {
      const body = Object.entries({ ...fields, [field]: value })
        .filter(([, term]) => term)
        .map(([name, term]) => "owl:" + name + " " + term)
        .join("; ");
      for (const loadAnnotationAxioms of modes)
        await expect(
          load(prefixes + pre + body + ';rdfs:comment "note" .', {
            loadAnnotationAxioms,
          }),
        ).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          predicate: owl + field,
          observed,
        });
    },
  );
}

test.each([
  [
    "owl:equivalentProperty",
    ":q",
    "EquivalentObjectProperties",
    "EquivalentDataProperties",
  ],
  [
    "owl:propertyDisjointWith",
    ":q",
    "DisjointDataProperties",
    "DisjointObjectProperties",
  ],
  [
    "rdf:type",
    "owl:FunctionalProperty",
    "FunctionalObjectProperty",
    "FunctionalDataProperty",
  ],
])(
  "redispatch of %s preserves the handler's payload ownership",
  async (p, o, first, second) => {
    for (const supplied of modes)
      for (const loadAnnotationAxioms of modes)
        for (const label of modes) {
          const { tuples } = await load(
            prefixes + relation(dual, ":p", p, o, label),
            { supplied, loadAnnotationAxioms },
          );
          const expected = [first, second].map((kind, i) => {
            const property = kind.includes("Object")
              ? "ObjectProperty"
              : "DataProperty";
            const operand = entity(property, "p");
            const payload = label && (!i || kind.startsWith("Equivalent"));
            return [
              "OWL" + kind + "Axiom",
              kind.startsWith("Functional")
                ? operand
                : [operand, entity(property, "q")],
              payload ? [labelTuple] : [],
            ];
          });
          expect(tuples).toHaveLength(6);
          expect(tuples).toEqual(expect.arrayContaining(expected));
        }
  },
);
