import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
import { compareTraversalOutcomes as same } from "../../util/owlapi-reference/java-traversal-comparison.mjs";

const seam = "../behavior/javaRdfTraversal.js";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const documentIRI = "urn:roles:document";
const owl = "http://www.w3.org/2002/07/owl#";
const swrl = "http://www.w3.org/2003/11/swrl#";
const turtle = (body) => prefixes + `@prefix swrl: <${swrl}> .\n` + body + "\n";
const xml = (body) =>
  `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#" xmlns:swrl="${swrl}" xmlns:owl="${owl}" xmlns:r="urn:roles:">${body}</rdf:RDF>`;
const iri = (value) => ["IRI", value];
const blank = (id) => ["blank", documentIRI, id];
const member = (id) => [
  "OWLClassAssertionAxiom",
  ["OWLClass", iri("urn:roles:C")],
  blank(id),
  [],
];
const annotation = (predicate, subject, object) => [
  "OWLAnnotationAssertionAxiom",
  ["OWLAnnotationProperty", iri(predicate)],
  subject,
  object,
  [],
];
const first = "_:genid2147483648";

// Each native reference starts in a fresh 5.5.1 JVM. The IRI operands must
// match exactly. Anonymous individuals may be renamed once per whole model.
async function check(text, count, expected, limit) {
  const format = text.startsWith("<rdf:RDF") ? "rdfxml" : "turtle";
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLManager, OWLDataFactory, OWLOntologyLoaderConfiguration } =
        await import("../../index.js");
      const { traversalSource, documentBlanks } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const { RdfXmlSyntaxAdapter } =
        await import("../parsing/rdfxml/rdfXmlSyntaxAdapter.js");
      async function load(route, loadAnnotationAxioms, maxAxioms) {
        const config = new OWLOntologyLoaderConfiguration({
          ...java,
          loadAnnotationAxioms,
          ...(maxAxioms === undefined ? {} : { maxAxioms }),
        });
        const source = traversalSource(
          { text, documentIRI, format },
          route === "direct" ? "string" : "stream",
          [7],
          [],
        );
        let ontology, metadata;
        if (route === "direct") {
          const dataset =
            format === "rdfxml"
              ? await new RdfXmlSyntaxAdapter().parse(source, config)
              : (await createTurtleSyntaxAdapter().parse(source, config))
                  .dataset;
          try {
            const translated = await new RdfToOwlTranslator({
              dataFactory: new OWLDataFactory(java),
            }).translate(dataset, { configuration: config, documentIRI });
            ontology = translated.ontology;
            metadata = translated.context.loaderMetaData;
          } finally {
            dataset.release();
          }
        } else {
          const manager = OWLManager.createOWLOntologyManager(java);
          ontology = await manager.loadOntologyFromOntologyDocument(
            source,
            config,
          );
          metadata = manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData();
        }
        return { ontology, metadata };
      }
      for (const route of ["direct", "manager"]) {
        for (const enabled of [true, false]) {
          const { ontology, metadata } = await load(route, enabled);
          const tuple = (a) => a.toStructuralTuple();
          const actual = documentBlanks({
            documentIRI,
            axioms: [...ontology.getAxioms()].map(tuple),
            annotations: [...ontology.getAnnotations()].map(tuple),
            unparsed: metadata.getUnparsedTriples(),
          });
          const axioms = expected(enabled);
          expect(actual.axioms).toHaveLength(axioms.length);
          expect(
            same(
              { documentIRI, axioms, annotations: [], unparsed: [] },
              actual,
            ),
          ).toBe(true);
          expect(metadata.getTripleCount()).toBe(count);
        }
        if (limit !== undefined)
          await expect(load(route, true, limit)).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxAxioms",
            limit,
          });
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

test.each(["rule_genid2147483648", "rule_genid2147483649", "rule_1"])(
  "a native rule owner cannot alias authored rdf:nodeID %s",
  (id) => {
    const type = '<rdf:type rdf:resource="urn:roles:C"/>';
    return check(
      xml(
        `<swrl:Imp rdf:about="urn:roles:r">${type}</swrl:Imp><rdf:Description rdf:nodeID="${id}">${type}</rdf:Description>`,
      ),
      3,
      () => [["SWRLRule", [], [], []], member("consumer"), member("authored")],
      2,
    );
  },
);

test.each(
  ["Class", "Property"].flatMap((kind) => [
    [kind, false],
    [kind, true],
  ]),
)(
  "the deprecated %s subject keeps its original XML allocation (second child %s)",
  (kind, second) => {
    const extra = second ? "<r:p><rdf:Description/></r:p>" : "";
    const body = `<rdf:Description><r:p><r:C/></r:p>${extra}<rdf:type rdf:resource="${owl}Deprecated${kind}"/></rdf:Description>`;
    const edge = (to) => annotation("urn:roles:p", blank("outer"), blank(to));
    const deprecated = annotation(owl + "deprecated", iri(first), [
      "OWLLiteral",
      "true",
      "",
      ["OWLDatatype", iri("http://www.w3.org/2001/XMLSchema#boolean")],
    ]);
    return check(xml(body), second ? 4 : 3, (enabled) =>
      enabled
        ? [
            member("child"),
            edge("child"),
            ...(second ? [edge("other")] : []),
            deprecated,
          ]
        : [member("child")],
    );
  },
);

const targets = ["Class", "Datatype", "DatatypeProperty", "ObjectProperty"];
const declaration = (kind, id) => [
  "OWLDeclarationAxiom",
  ["OWL" + (kind === "DatatypeProperty" ? "DataProperty" : kind), iri(id)],
  [],
];
test.each(targets)(
  "declaredAs owl:%s constructs from a blank callback IRI",
  (kind) => {
    const term = "owl:" + kind;
    return check(
      turtle(`_:x owl:declaredAs ${term} .`),
      1,
      () => [declaration(kind, "_:genid-nodeid-_:x")],
      0,
    );
  },
);
test.each(targets)(
  "generated and labelled native callbacks for declaredAs owl:%s",
  async (kind) => {
    const link = `<owl:declaredAs rdf:resource="${owl + kind}"/>`;
    await check(
      turtle(`[] owl:declaredAs owl:${kind} .`),
      1,
      () => [declaration(kind, first)],
      0,
    );
    await check(
      xml(`<rdf:Description>${link}</rdf:Description>`),
      1,
      () => [declaration(kind, first)],
      0,
    );
    await check(
      xml(`<rdf:Description rdf:nodeID="x">${link}</rdf:Description>`),
      1,
      () => [declaration(kind, "_:genid-nodeid-x")],
      0,
    );
  },
);
test("declaredAs still distinguishes an ordinary named declaration and an unknown target", async () => {
  await check(
    turtle(":x owl:declaredAs owl:Class ."),
    1,
    () => [declaration("Class", "urn:roles:x")],
    0,
  );
  await check(turtle("_:x owl:declaredAs :Unknown ."), 1, () => []);
});
