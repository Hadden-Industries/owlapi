import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const documentIRI = "urn:roles:document";
const xml = (body) =>
  `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#" xmlns:owl="http://www.w3.org/2002/07/owl#">${body}</rdf:RDF>`;
const p = "urn:roles:p",
  C = "urn:roles:C";
const generated = "_:genid2147483648";
const turtleLabel = "_:genid-nodeid-_:x";
const annotationProperty = (value) => ["OWLAnnotationProperty", ["IRI", value]];

// Each reference is from a fresh native 5.5.1 parser. TPPropertyDomainHandler
// uses the two callback IRIs directly, even when they denote anonymous nodes.
async function check(
  text,
  subject,
  target,
  declared,
  count,
  { kind = "Domain", routes = ["direct", "manager"] } = {},
) {
  const format = text.startsWith("<rdf:RDF") ? "rdfxml" : "turtle";
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLManager, OWLDataFactory, OWLOntologyLoaderConfiguration } =
        await import("../../index.js");
      const { traversalSource } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const { RdfXmlSyntaxAdapter } =
        await import("../parsing/rdfxml/rdfXmlSyntaxAdapter.js");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      async function load(route, loadAnnotationAxioms, maxAxioms) {
        const config = new OWLOntologyLoaderConfiguration({
          ...java,
          parsingMode: "compatible",
          loadAnnotationAxioms,
          maxAxioms,
        });
        const source = traversalSource(
          { format, documentIRI, text },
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
        expect(metadata.getUnparsedTriples()).toEqual([]);
        expect(metadata.getTripleCount()).toBe(count);
        return [...ontology.getAxioms()].map((a) => a.toStructuralTuple());
      }
      const property = annotationProperty(subject);
      const base = declared ? [["OWLDeclarationAxiom", property, []]] : [];
      const annotation = [
        "OWLAnnotationProperty" + kind + "Axiom",
        property,
        ["IRI", target],
        [],
      ];
      for (const route of routes) {
        // Suppression consumes the same statement without charging an axiom.
        expect(await load(route, false, base.length)).toEqual(base);
        const enabled = await load(route, true, base.length + 1);
        expect(enabled).toHaveLength(base.length + 1);
        expect(enabled).toEqual(expect.arrayContaining([...base, annotation]));
        await expect(load(route, true, base.length)).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAxioms",
          limit: base.length,
        });
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

for (const declared of [true, false]) {
  const owner = declared ? "owl:AnnotationProperty" : "rdf:Description";
  const ttl = (term) =>
    prefixes +
    (declared ? ":p a owl:AnnotationProperty; " : ":p ") +
    "rdfs:domain " +
    term +
    " .\n";
  const rdfxml = (domain) =>
    xml(`<${owner} rdf:about="urn:roles:p">${domain}</${owner}>`);
  test.each([
    ["labelled Turtle", ttl("_:x"), turtleLabel],
    ["generated Turtle", ttl("[]"), generated],
    [
      "labelled XML",
      rdfxml('<rdfs:domain rdf:nodeID="x"/>'),
      "_:genid-nodeid-x",
    ],
    [
      "generated XML",
      rdfxml("<rdfs:domain><rdf:Description/></rdfs:domain>"),
      generated,
    ],
    ["ordinary IRI", ttl(":C"), C],
  ])(
    `${declared ? "declared" : "unclassified"} annotation domain uses the %s target`,
    (_label, text, target) =>
      check(text, p, target, declared, declared ? 2 : 1),
  );
}

test.each([
  [prefixes + "_:p rdfs:domain :C .\n", "_:genid-nodeid-_:p", C, 1],
  [prefixes + "[] rdfs:domain :C .\n", generated, C, 1],
  [prefixes + "_:p rdfs:domain _:x .\n", "_:genid-nodeid-_:p", turtleLabel, 1],
  [
    xml(
      '<rdf:Description rdf:nodeID="p"><rdfs:domain rdf:resource="urn:roles:C"/></rdf:Description>',
    ),
    "_:genid-nodeid-p",
    C,
    1,
  ],
])(
  "the property uses its own callback IRI in case %#",
  (text, subject, target, count) => check(text, subject, target, false, count),
);

// Manager discovery still rejects explicit declarations on a blank node
// before this reader runs. Keep the native result for direct reconstruction.
test("the blank declaration supplies a role without a declaration axiom", () =>
  check(
    prefixes + "_:p a owl:AnnotationProperty; rdfs:domain _:x .\n",
    "_:genid-nodeid-_:p",
    turtleLabel,
    false,
    2,
    { routes: ["direct"] },
  ));

test("the named annotation range retains its own dispatch", () =>
  check(
    prefixes + ":p a owl:AnnotationProperty; rdfs:range :C .\n",
    p,
    C,
    true,
    2,
    { kind: "Range" },
  ));
