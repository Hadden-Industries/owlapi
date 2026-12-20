import { expect, jest, test } from "@jest/globals";

import * as comparison from "../model/ontologyStructuralIsomorphism.js";
import { createSourcePreservingDataFactory } from "../../model/owlDataFactory.js";
import { readSourceArity } from "../model/sourceArity.js";
import { swrlRule } from "../model/swrl.js";
import { RdfToOwlTranslator } from "../mapping/rdfToOwlTranslator.js";
import * as api from "../../index.js";
const translator = RdfToOwlTranslator.prototype;
const {
  OWLDocumentFormats: formats,
  OWLManager,
  StringDocumentSource,
  StringDocumentTarget,
  StreamDocumentTarget,
} = api;
const manager = () =>
  OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
const load = (owner, text, format = formats.FUNCTIONAL) =>
  owner.loadOntologyFromOntologyDocument(
    new StringDocumentSource(text, { format }),
    { parsingMode: "compatible", loadAnnotationAxioms: false },
  );
const data =
  "DataSomeValuesFrom(<urn:p> <http://www.w3.org/2001/XMLSchema#string>)";
const label = "http://www.w3.org/2000/01/rdf-schema#label";
const alias = "http://www.daml.org/2001/03/daml+oil#label";
const rule = (property, value = "tag", predicate) =>
  `DLSafeRule(Annotation(<${property}> "${value}") Body(${predicate ? `ClassAtom(${predicate} Variable(<urn:v>))` : ""}) Head())`;
const pair = rule("urn:p", "tag", data) + " " + rule("urn:p", "second", data);
const unlabelled = (predicate) =>
  `DLSafeRule(Body(ClassAtom(${predicate} Variable(<urn:v>))) Head())`;
const hasValue = (property, id) => `ObjectHasValue(<urn:${property}> _:${id})`;
const declaration = "Declaration(DataProperty(<urn:p>)) ";
const existential = unlabelled("DataSomeValuesFrom(<urn:p> <urn:D>)");

const ordinaryPrefix = `<?xml version="1.0"?>
<rdf:RDF xmlns="urn:prefix:o#"
     xml:base="urn:prefix:o"
     xmlns:owl="http://www.w3.org/2002/07/owl#"
     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
     xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#">
    <owl:Ontology rdf:about="urn:prefix:o">
        <rdfs:comment rdf:parseType="Literal">`;

const annotatedRule = rule("urn:example:tag", "value");
const ordinaryBody = "Declaration(Class(<urn:prefix:C>))";
test.each([
  ["ordinary", ordinaryBody],
  [
    "conflicting rule",
    "Declaration(DataProperty(<urn:example:tag>)) " + annotatedRule,
  ],
  [
    "supported rule",
    "Declaration(AnnotationProperty(<urn:example:tag>)) " + annotatedRule,
  ],
  ["singleton", ordinaryBody],
])("RDF/XML failure prefix and publication for %s", async (kind, body) => {
  for (const xml of ["<invalid>", "<valid/>", ""]) {
    const owner = manager();
    const annotation = xml
      ? `Annotation(rdfs:comment "${xml}"^^rdf:XMLLiteral) `
      : "";
    const original = await load(
      owner,
      `Ontology(<urn:prefix:o> ${annotation}${body})`,
    );
    if (kind === "singleton") {
      const factory = createSourcePreservingDataFactory(
        owner.getOWLDataFactory(),
      );
      const s = factory.getOWLNamedIndividual(api.IRI.create("urn:example:s"));
      owner.addAxiom(original, factory.getOWLSameIndividualAxiom([s, s]));
    }
    expect(original.getAxiomsByType("SWRLRule").size).toBe(
      Number(kind.endsWith("rule")),
    );
    expect(
      [...original.getAnnotations()].map((a) => a.value.lexicalForm),
    ).toEqual(xml ? [xml] : []);
    const primed = new StringDocumentTarget(),
      empty = new StringDocumentTarget();
    await owner.saveOntology(original, formats.FUNCTIONAL, primed);
    const prior = primed.toString();
    expect(prior).not.toBe("");
    const chunks = [];
    const sink = jest.fn(async (stream) => {
      for await (const part of stream) chunks.push(Buffer.from(part));
    });
    const targets = [primed, empty, new StreamDocumentTarget(sink)];
    const save = (target) =>
      owner.saveOntology(original, formats.RDF_XML, target);
    const malformed = xml === "<invalid>";
    if (malformed || kind === "conflicting rule") {
      const refusal = malformed
        ? {
            code: "ONTOLOGY_STORAGE_FAILED",
            message: "XML literal is not self contained",
            cause: { code: "XML_PARSE_ERROR" },
          }
        : {
            code: "ONTOLOGY_STORAGE_FAILED",
            reason: "ONTOLOGY_NOT_REPRESENTABLE",
          };
      for (const target of targets)
        await expect(save(target)).rejects.toMatchObject(refusal);
      // Only a writing pass outside projection owns a publishable prefix.
      const ordinary = kind === "ordinary";
      expect(empty.toString()).toBe(ordinary ? ordinaryPrefix : "");
      expect(primed.toString()).toBe(prior + empty.toString());
      expect(sink).toHaveBeenCalledTimes(Number(ordinary));
      expect(chunks).toHaveLength(0);
    } else {
      for (const target of targets) await save(target);
      expect(sink).toHaveBeenCalledTimes(1);
      expect(empty.toString()).not.toBe("");
      expect(primed.toString()).toBe(prior + empty.toString());
      expect(Buffer.concat(chunks).toString("utf8")).toBe(empty.toString());
      const reader = manager();
      const actual = await load(reader, empty.toString(), formats.RDF_XML);
      expect(actual.getAxiomCount()).toBe(original.getAxiomCount());
      for (const axiom of original.getAxioms())
        expect(actual.containsAxiom(axiom)).toBe(true);
      expect([...actual.getAnnotations()]).toHaveLength(Number(Boolean(xml)));
      expect(
        reader
          .getOntologyFormat(actual)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples(),
      ).toEqual([]);
    }
  }
});

const plainType = api.IRI.create(
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#PlainLiteral",
);
const stringType = api.IRI.create("http://www.w3.org/2001/XMLSchema#string");
const upper = "en-GB";
const lower = "en-gb";

// The typed PlainLiteral overload retains the tag spelling. Build the
// expected model separately with the RDF language overload.
function literalDocument(kind, tags, mapped = false) {
  const owner = manager();
  const ontology = owner.createOntology();
  const factory = createSourcePreservingDataFactory(owner.getOWLDataFactory());
  const who = factory.getOWLNamedIndividual(api.IRI.create("urn:example:s"));
  const property = factory.getOWLAnnotationProperty(api.IRI.create(label));
  const literals = tags.map((tag) => {
    if (kind === "string")
      return factory.getOWLLiteral("note@" + tag, stringType);
    if (mapped) return factory.getOWLLiteral("note", tag.toLowerCase());
    const literal = factory.getOWLLiteral("note@" + tag, plainType);
    expect(literal.toStructuralTuple().slice(1, 3)).toEqual(["note", tag]);
    return literal;
  });
  const notes = literals.map((literal) =>
    factory.getOWLAnnotation(property, literal),
  );
  const add = (axiom) => owner.addAxiom(ontology, axiom);
  const same = (annotations) =>
    factory.getOWLSameIndividualAxiom([who, who], annotations);
  if (kind === "nested") {
    const p = factory.getOWLDataProperty(api.IRI.create("urn:example:p"));
    add(factory.getOWLDeclarationAxiom(p));
    const choices = factory.getOWLDataOneOf(literals);
    expect(choices.values).toHaveLength(tags.length);
    const restriction = factory.getOWLDataSomeValuesFrom([p], choices);
    add(factory.getOWLEquivalentClassesAxiom([restriction, restriction]));
  } else if (kind === "variants") {
    for (const note of notes) add(same([note]));
    expect(ontology.getAxiomCount()).toBe(tags.length);
  } else if (kind === "binary") {
    const other = factory.getOWLNamedIndividual(
      api.IRI.create("urn:example:t"),
    );
    add(factory.getOWLSameIndividualAxiom([who, other], notes));
  } else {
    if (kind !== "rule") {
      const relation = same(notes);
      expect(relation.annotations).toHaveLength(tags.length);
      add(relation);
    }
    if (kind === "shared" || kind === "rule") add(swrlRule([], [], notes));
    if (kind === "unrelated")
      add(
        swrlRule(
          [],
          [],
          [factory.getOWLAnnotation(property, factory.getOWLLiteral("other"))],
        ),
      );
  }
  if (kind !== "rule" && kind !== "binary") {
    const field = kind === "nested" ? "classExpressions" : "individuals";
    const relations = [...ontology.getAxioms()].filter((a) => a[field]);
    expect(relations).toHaveLength(kind === "variants" ? tags.length : 1);
    for (const relation of relations) {
      expect(relation[field]).toHaveLength(1);
      expect(readSourceArity(relation)).toEqual({
        field,
        originalCount: 2,
        minimum: 2,
      });
    }
  }
  return { owner, ontology };
}

for (const format of [formats.TURTLE, formats.RDF_XML]) {
  test.each([
    ["same", [upper]],
    ["same", [lower]],
    ["rule", [upper]],
    ["shared", [upper]],
    ["shared", [lower]],
    ["unrelated", [upper]],
    ["string", [upper]],
    ["binary", [upper]],
    ["same", [lower, "fr"]],
    ["variants", [lower, "fr"]],
    ["nested", [upper]],
    ["nested", [lower]],
    ["nested", [lower, "fr"]],
  ])(
    format.key + " projects %s literals %j on both targets",
    async (kind, tags) => {
      const { owner, ontology } = literalDocument(kind, tags);
      const expected = literalDocument(kind, tags, true).ontology;
      const before = [...ontology.getAxioms()].map((a) =>
        a.toStructuralTuple(),
      );
      const string = new StringDocumentTarget(),
        chunks = [];
      const stream = new StreamDocumentTarget(async (parts) => {
        for await (const part of parts) chunks.push(Buffer.from(part));
      });
      const prepare = jest.spyOn(translator, "prepare");
      try {
        for (const target of [string, stream]) {
          prepare.mockClear();
          await owner.saveOntology(ontology, format, target);
          expect(prepare).toHaveBeenCalledTimes(kind === "binary" ? 0 : 1);
        }
      } finally {
        prepare.mockRestore();
      }
      expect(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
      ).toEqual(before);
      const bytes = Buffer.concat(chunks);
      expect(bytes.length).toBeGreaterThan(0);
      expect(bytes.equals(Buffer.from(string.toString(), "utf8"))).toBe(true);
      for (const options of [{ format }, {}]) {
        for (const source of [
          new StringDocumentSource(string.toString(), options),
          new api.StreamDocumentSource(function* () {
            for (let offset = 0; offset < bytes.length; offset += 7)
              yield bytes.subarray(offset, offset + 7);
          }, options),
        ]) {
          const reader = manager();
          const actual = await reader.loadOntologyFromOntologyDocument(source, {
            parsingMode: "compatible",
          });
          expect(actual.getAxiomCount()).toBe(expected.getAxiomCount());
          for (const axiom of expected.getAxioms())
            expect(actual.containsAxiom(axiom)).toBe(true);
          expect(
            reader
              .getOntologyFormat(actual)
              .getOntologyLoaderMetaData()
              .getUnparsedTriples(),
          ).toEqual([]);
        }
      }
    },
  );

  test.each(["same", "variants", "nested"])(
    format.key + " refuses folded %s members before opening either target",
    async (kind) => {
      const { owner, ontology } = literalDocument(kind, [upper, lower]);
      const before = [...ontology.getAxioms()].map((a) =>
        a.toStructuralTuple(),
      );
      const string = new StringDocumentTarget(),
        sink = jest.fn();
      for (const target of [string, new StreamDocumentTarget(sink)]) {
        await expect(
          owner.saveOntology(ontology, format, target),
        ).rejects.toMatchObject({
          code: "ONTOLOGY_STORAGE_FAILED",
          reason: "ONTOLOGY_NOT_REPRESENTABLE",
        });
      }
      expect(string.toString()).toBe("");
      expect(sink).not.toHaveBeenCalled();
      expect(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
      ).toEqual(before);
    },
  );
}

for (const format of [formats.TURTLE, formats.RDF_XML]) {
  test.each([
    ["inferred data role", pair],
    ["normalized annotation predicates", rule(alias) + " " + rule(label)],
    ["single changed predicate", rule(alias)],
    [
      "unannotated class alias",
      unlabelled("<http://www.daml.org/2001/03/daml+oil#Thing>"),
    ],
    ["unannotated data restriction", declaration + existential],
    ...[
      "InverseObjectProperties(<urn:p> <urn:q>)",
      "InverseObjectProperties(<urn:q> <urn:p>)",
      "ReflexiveObjectProperty(<urn:p>)",
      "AsymmetricObjectProperty(<urn:p>)",
    ].map((axiom) => [axiom, axiom + " " + rule("urn:p", "label")]),
  ])(format.key + " refuses %s before publication", async (_name, body) => {
    const owner = manager();
    const source = await load(owner, `Ontology(${body})`);
    const refusal = { reason: "ONTOLOGY_NOT_REPRESENTABLE" };
    const sink = jest.fn((chunks) => {
      for (const chunk of chunks) void chunk;
    });
    await expect(
      owner.saveOntology(source, format, new StreamDocumentTarget(sink)),
    ).rejects.toMatchObject(refusal);
    expect(sink).not.toHaveBeenCalled();
    const target = new StringDocumentTarget();
    await expect(
      owner.saveOntology(source, format, target),
    ).rejects.toMatchObject(refusal);
    expect(target.toString()).toBe("");
  });

  test.each([
    ["declared annotation", "Declaration(AnnotationProperty(<urn:p>)) " + pair],
    [
      "both declared roles",
      "Declaration(AnnotationProperty(<urn:p>)) Declaration(DataProperty(<urn:p>)) " +
        pair,
    ],
    ["unrelated predicate", rule("urn:q", "note", data)],
    [
      "object restriction",
      rule("urn:p", "note", "ObjectSomeValuesFrom(<urn:p> <urn:C>)"),
    ],
    ["canonical label", rule(label)],
    [
      "declared filler",
      declaration + "Declaration(Datatype(<urn:D>)) " + existential,
    ],
    ["unchanged class operand", unlabelled("<urn:C>")],
    [
      "other property",
      "ReflexiveObjectProperty(<urn:q>) " + rule("urn:p", "label"),
    ],
  ])(format.key + " preserves %s", async (_name, body) => {
    const owner = manager();
    const source = await load(owner, `Ontology(${body})`);
    const target = new StringDocumentTarget();
    await owner.saveOntology(source, format, target);
    const actual = await load(manager(), target.toString(), format);
    const rules = source.getAxiomsByType("SWRLRule");
    expect(rules.size).toBeGreaterThan(0);
    expect(actual.getAxiomsByType("SWRLRule").size).toBe(rules.size);
    for (const r of rules) expect(actual.containsAxiom(r)).toBe(true);
  });

  test(
    format.key + " keeps a literal out of anonymous occurrence paths",
    async () => {
      const literal = "marker".repeat(512);
      const predicate = `ObjectIntersectionOf(DataHasValue(<urn:d> "${literal}") ObjectOneOf(_:a _:b _:c _:d _:e _:f _:g _:h))`;
      const owner = manager();
      const source = await load(owner, `Ontology(${unlabelled(predicate)})`);
      const target = new StringDocumentTarget();
      const stringify = JSON.stringify;
      const copies = [];
      const trace = jest
        .spyOn(JSON, "stringify")
        .mockImplementation((value, ...args) => {
          const result = stringify(value, ...args);
          if (
            value?.[0]?.[0] === "structural-object" &&
            value[0][1] === "SWRLRule"
          ) {
            copies.push(result.split(literal).length - 1);
          }
          return result;
        });
      try {
        await owner.saveOntology(source, format, target);
      } finally {
        trace.mockRestore();
      }
      expect(copies).toEqual([1, 1]);
      const restored = await load(manager(), target.toString(), format);
      expect(comparison.compareOntologies(source, restored).equal).toBe(true);
    },
  );

  test(
    format.key +
      " checks all scoped rules in one reconstruction and preserves a shared individual",
    async () => {
      const owner = manager();
      const body =
        rule("urn:p", "label", hasValue("p", "obj")) +
        " " +
        unlabelled(hasValue("q", "obj"));
      const source = await load(owner, `Ontology(${body})`);
      const trace = jest.spyOn(translator, "prepare");
      const target = new StringDocumentTarget();
      try {
        await owner.saveOntology(source, format, target);
        expect(trace).toHaveBeenCalledTimes(1);
        const emptyManager = manager();
        const empty = await load(
          emptyManager,
          "Ontology(Declaration(Class(<urn:C>)))",
        );
        await emptyManager.saveOntology(
          empty,
          format,
          new StringDocumentTarget(),
        );
        expect(trace).toHaveBeenCalledTimes(1);
      } finally {
        trace.mockRestore();
      }
      for (const enabled of [true, false]) {
        const restored = await manager().loadOntologyFromOntologyDocument(
          new StringDocumentSource(target.toString(), { format }),
          { parsingMode: "compatible", loadAnnotationAxioms: enabled },
        );
        expect(comparison.compareOntologies(source, restored).equal).toBe(true);
        const rules = [...restored.getAxiomsByType("SWRLRule")];
        expect(rules).toHaveLength(2);
        expect(
          rules[0].body[0].predicate.individual.equals(
            rules[1].body[0].predicate.individual,
          ),
        ).toBe(true);
      }
    },
  );
}

test("the scoped comparison preserves side boundaries and one bijection across all rules", async () => {
  const atom = (p, id) => `ClassAtom(${hasValue(p, id)} Variable(<urn:v>))`;
  const group = (body, head) => `DLSafeRule(Body(${body}) Head(${head}))`;
  const rules = async (body) => [
    ...(await load(manager(), `Ontology(${body})`)).getAxiomsByType("SWRLRule"),
  ];
  const original = await rules(
    group(
      atom("p", "x") + " " + atom("q", "x"),
      atom("s", "x") + " " + atom("t", "x"),
    ) +
      " " +
      unlabelled(hasValue("r", "x")),
  );
  const reversed = group(
    atom("q", "z") + " " + atom("p", "z"),
    atom("t", "z") + " " + atom("s", "z"),
  );
  const owner = manager();
  const model = await load(
    owner,
    `Ontology(${unlabelled(hasValue("r", "z"))} ${reversed})`,
  );
  const renamed = [...model.getAxiomsByType("SWRLRule")];
  const split = await rules(
    unlabelled(hasValue("r", "other")) + " " + reversed,
  );
  const swapped = await rules(
    group(
      atom("s", "x") + " " + atom("t", "x"),
      atom("p", "x") + " " + atom("q", "x"),
    ) +
      " " +
      unlabelled(hasValue("r", "x")),
  );
  expect(comparison.compareRdfProjectionCollections(original, renamed)).toBe(
    true,
  );
  expect(comparison.compareRdfProjectionCollections(original, split)).toBe(
    false,
  );
  expect(comparison.compareRdfProjectionCollections(split, original)).toBe(
    false,
  );
  expect(comparison.compareRdfProjectionCollections(original, swapped)).toBe(
    false,
  );
  for (const format of [formats.TURTLE, formats.RDF_XML]) {
    const target = new StringDocumentTarget();
    await owner.saveOntology(model, format, target);
    const restored = await load(manager(), target.toString(), format);
    const actual = [...restored.getAxiomsByType("SWRLRule")];
    expect(comparison.compareRdfProjectionCollections(original, actual)).toBe(
      true,
    );
    expect(comparison.compareRdfProjectionCollections(split, actual)).toBe(
      false,
    );
    expect(comparison.compareRdfProjectionCollections(swapped, actual)).toBe(
      false,
    );
  }
});
