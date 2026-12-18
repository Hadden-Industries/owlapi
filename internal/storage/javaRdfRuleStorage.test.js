import { expect, jest, test } from "@jest/globals";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
let api, comparison, translator;
try {
  await jest.isolateModulesAsync(async () => {
    api = await import("../../index.js");
    comparison = await import("../model/ontologyStructuralIsomorphism.js");
    translator = (await import("../mapping/rdfToOwlTranslator.js"))
      .RdfToOwlTranslator.prototype;
  });
} finally {
  jest.unstable_unmockModule(seam);
}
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
      const trace = jest.spyOn(translator, "translate");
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
