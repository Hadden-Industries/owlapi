import { expect, jest, test } from "@jest/globals";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
let api;
try {
  await jest.isolateModulesAsync(async () => {
    api = await import("../../index.js");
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

for (const format of [formats.TURTLE, formats.RDF_XML]) {
  test.each([
    ["inferred data role", pair],
    ["normalized annotation predicates", rule(alias) + " " + rule(label)],
    ["single changed predicate", rule(alias)],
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
}
