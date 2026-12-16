import { expect, jest, test } from "@jest/globals";
import { compareTraversalOutcomes as same } from "../../util/owlapi-reference/java-traversal-comparison.mjs";

const gate = "../behavior/javaRdfTraversal.js";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const documentIRI = "urn:roles:document";
const swrl = "http://www.w3.org/2003/11/swrl#";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const owl = "http://www.w3.org/2002/07/owl#";
const start = `@prefix swrl: <${swrl}>.
  @prefix owl: <${owl}>.
  @prefix daml: <http://www.daml.org/2001/03/daml+oil#>.
  @prefix rdfs: <${rdfs}>.
<urn:v> a swrl:Variable .
`;
const body =
  "swrl:body ([ a swrl:ClassAtom; swrl:classPredicate owl:Thing; swrl:argument1 <urn:v> ])";
// Frozen public observations on the released reader. Keep the final LF.
const fixtures = [
  [
    "after",
    `<urn:rule> a <${swrl}Imp>; <${rdfs}label> "hi" .\n`,
    "cee0e9e4da22132800a9433a0c8f723ec07598250cf6efab1f522dfbc0d32a33",
  ],
  [
    "before",
    `<urn:rule> <${rdfs}label> "hi"; a <${swrl}Imp> .\n`,
    "3a9ccbea2d1a515edf4fc3bd019dac797dacf0dee82f3afbb603e18a3109a5d8",
  ],
  [
    "named",
    start + `<urn:rule> a swrl:Imp; ${body}; rdfs:label "hi" .\n`,
    "0b90a5e665d617315329b966314f613353167fef4915e51581c7a8106aebcaa1",
  ],
  [
    "resource",
    start + `<urn:rule> a swrl:Imp; ${body}; rdfs:seeAlso <urn:doc> .\n`,
    "cc0b61911a935164651bdd04ddba136e7b60cc69f1e22e6b03121cfb4b1476bb",
  ],
  [
    "both",
    start +
      `<urn:rule> a swrl:Imp; ${body}; rdfs:label "hi"; rdfs:seeAlso <urn:doc> .\n`,
    "2ac773559915d6324378ddc5289f403a4a4b7b100dbe27cd7ef70467ed0ff382",
  ],
  [
    "early",
    start +
      `<urn:rule> rdfs:label "hi"; rdfs:seeAlso <urn:doc>; ${body}; a swrl:Imp .\n`,
    "8cf8f56a9230720e62b493c0faa50e4842ea14649815ec23c2c03d8a47d84c67",
  ],
  [
    "labelled",
    start + `_:r a swrl:Imp; ${body}; rdfs:label "hi" .\n`,
    "9aea6984b670d0799d856aba50f0dfbc5a57436c8a22c920496926c3645d7f2a",
  ],
  [
    "blank",
    start + `[] a swrl:Imp; ${body}; rdfs:label "hi" .\n`,
    "a729294c87cf932fa76784911ae434aaed93a5f3f6df77450fc6d3f017017cd7",
  ],
];
const iri = (name) => ["IRI", name];
const blank = (id) => ["blank", documentIRI, id];
const label = [
  "OWLLiteral",
  "hi",
  "",
  ["OWLDatatype", iri("http://www.w3.org/2001/XMLSchema#string")],
];
const property = (p) => ["OWLAnnotationProperty", iri(p)];
const assertion = (p, s, o) => [
  "OWLAnnotationAssertionAxiom",
  property(p),
  s,
  o,
  [],
];
function expected(id, rio, enabled) {
  const named = id !== "blank" && id !== "labelled";
  const members = id !== "after" && id !== "before";
  const attached = !named || (rio && ["after", "both", "named"].includes(id));
  const atom = [
    "SWRLClassAtom",
    ["OWLClass", iri(owl + "Thing")],
    ["SWRLVariable", iri("urn:v")],
  ];
  const axioms = [
    [
      "SWRLRule",
      named ? [] : [atom],
      [],
      attached ? [["OWLAnnotation", property(rdfs + "label"), label, []]] : [],
    ],
  ];
  if (enabled && named) {
    if (members)
      axioms.push(
        assertion(swrl + "body", iri("urn:rule"), blank("list")),
        assertion(swrl + "argument1", blank("atom"), iri("urn:v")),
        assertion(swrl + "classPredicate", blank("atom"), iri(owl + "Thing")),
      );
    if (members && id !== "named")
      axioms.push(assertion(rdfs + "seeAlso", iri("urn:rule"), iri("urn:doc")));
    if (!attached && id !== "resource")
      axioms.push(assertion(rdfs + "label", iri("urn:rule"), label));
  }
  return {
    documentIRI,
    ontologyIRI: null,
    versionIRI: null,
    axioms,
    annotations: [],
    imports: [],
    unparsed: [],
    headerState: "PARSED_ONE_HEADER",
    guessedDeclarations: [],
    tripleCount: members ? (id === "both" || id === "early" ? 10 : 9) : 2,
  };
}

async function checkRoute(route, format, enabled) {
  const { OWLManager, OWLDataFactory, OWLOntologyLoaderConfiguration } =
    await import("../../index.js");
  const { traversalSource, traversalIdentity, documentBlanks } =
    await import("../../util/owlapi-reference/java-traversal-observation.mjs");
  const { createTurtleSyntaxAdapter } =
    await import("../parsing/rdf/n3SyntaxAdapter.js");
  const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
  const { JavaRdfTraversal } = await import("./javaRdfTraversal.js");
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    parsingMode: "compatible",
    loadAnnotationAxioms: enabled,
  });

  async function load(input) {
    if (route === "direct") {
      const { dataset } = await createTurtleSyntaxAdapter().parse(
        input,
        configuration,
      );
      try {
        expect(dataset.capturesJavaOccurrences).toBe(true);
        const { ontology, context } = await new RdfToOwlTranslator({
          dataFactory: new OWLDataFactory(java),
        }).translate(dataset, { configuration, documentIRI });
        return {
          ontology,
          meta: context.loaderMetaData,
          document: context.documentIRI,
        };
      } finally {
        dataset.release();
      }
    }
    const manager = OWLManager.createOWLOntologyManager(java);
    const { ontology, documents } =
      await manager.loadOntologyGraphFromOntologyDocument(input, configuration);
    const selected = manager.getOntologyFormat(ontology);
    expect(selected.key).toBe("turtle");
    return {
      ontology,
      meta: selected.getOntologyLoaderMetaData(),
      document: documents[0].context.documentIRI,
    };
  }

  // A direct adapter call has no manager selection, even with no format hint.
  const rio = route === "manager" && format === "auto";
  const reader = jest.spyOn(JavaRdfTraversal.prototype, "interpret");
  const mismatches = [];
  try {
    for (const [id, text, digest] of fixtures) {
      const wanted = expected(id, rio, enabled);
      for (const transport of ["string", "stream"]) {
        reader.mockClear();
        const reads = [],
          chunks = [];
        const input = traversalSource(
          { text, format, documentIRI },
          transport,
          [7],
          reads,
          chunks,
        );
        const { ontology, meta, document } = await load(input);
        expect(reader).toHaveBeenCalledTimes(1);
        expect([...new Set(reads)]).toEqual([digest]);
        if (transport === "stream") {
          const size = new TextEncoder().encode(text).length;
          const widths = Array.from({ length: Math.ceil(size / 7) }, (_, i) =>
            Math.min(7, size - 7 * i),
          );
          expect(chunks.length).toBeGreaterThan(0);
          for (const actual of chunks) expect(actual).toEqual(widths);
        }
        const actual = documentBlanks({
          ...traversalIdentity(ontology, document.value),
          axioms: [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
          annotations: [...ontology.getAnnotations()].map((a) =>
            a.toStructuralTuple(),
          ),
          imports: [...ontology.getImportsDeclarations()].map(
            (d) => d.iri.value,
          ),
          unparsed: meta.getUnparsedTriples(),
          tripleCount: meta.getTripleCount(),
          headerState: meta.getHeaderState(),
          guessedDeclarations: meta.getGuessedDeclarations(),
        });
        if (!same(wanted, actual))
          mismatches.push({ id, transport, expected: wanted, actual });
      }
    }
    expect(mismatches).toEqual([]);
  } finally {
    reader.mockRestore();
  }
}

for (const route of ["direct", "manager"])
  for (const format of ["turtle", "auto"])
    test.each([true, false])(
      `${route} ${format} keeps named rule label ownership with loadAnnotationAxioms=%s`,
      async (enabled) => {
        jest.unstable_mockModule(gate, () => ({
          javaTraversalEnabled: () => true,
        }));
        try {
          await jest.isolateModulesAsync(() =>
            checkRoute(route, format, enabled),
          );
        } finally {
          jest.unstable_unmockModule(gate);
        }
      },
    );
