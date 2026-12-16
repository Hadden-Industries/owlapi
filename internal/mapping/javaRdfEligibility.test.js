import { expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";
const seam = "../behavior/javaRdfTraversal.js";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const extra =
  "@prefix swrl: <http://www.w3.org/2003/11/swrl#> .\n@prefix daml: <http://www.daml.org/2001/03/daml+oil#> .\n";
const name = (s) => "urn:roles:" + s;
const owl = "http://www.w3.org/2002/07/owl#";
const iri = (s) => ["IRI", s.includes(":") ? s : name(s)];
const op = (s) => ["OWLObjectProperty", iri(s)];
const dp = (s) => ["OWLDataProperty", iri(s)];
const dataRange = (s) => [
  "OWLDataPropertyRangeAxiom",
  dp("q"),
  ["OWLDatatype", iri(s)],
  [],
];
const typed = (s) => ["OWLDeclarationAxiom", s, []];

async function withReaders(run) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLManager, OWLDataFactory, OWLOntologyLoaderConfiguration } =
        await import("../../index.js");
      const { traversalSource } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      const direct = (dataset, configuration) =>
        new RdfToOwlTranslator({
          dataFactory: new OWLDataFactory(java),
        }).translate(dataset, {
          configuration,
          documentIRI: "urn:roles:document",
        });
      async function load(
        text,
        settings = {},
        route = "direct",
        transport = "string",
      ) {
        const input = traversalSource(
          {
            id: "case",
            text: prefixes + text + "\n",
            format: "turtle",
            documentIRI: "urn:roles:document",
          },
          transport,
          [7],
          [],
        );
        const configuration = new OWLOntologyLoaderConfiguration({
          ...java,
          ...settings,
        });
        let o, m, d;
        if (route === "direct") {
          const { dataset } = await createTurtleSyntaxAdapter().parse(
            input,
            configuration,
          );
          try {
            const { ontology, context } = await direct(dataset, configuration);
            o = ontology;
            m = context.loaderMetaData;
            d = context.diagnostics;
          } finally {
            dataset.release();
          }
        } else {
          const manager = OWLManager.createOWLOntologyManager(java);
          const { ontology, documents } =
            await manager.loadOntologyGraphFromOntologyDocument(
              input,
              configuration,
            );
          o = ontology;
          m = manager.getOntologyFormat(o).getOntologyLoaderMetaData();
          d = documents[0].context.diagnostics;
        }
        const axioms = [...o.getAxioms()].map((a) => a.toStructuralTuple());
        return {
          axioms,
          pending: m.getUnparsedTriples(),
          count: m.getTripleCount(),
          diagnostics: d.filter((x) => x.code !== "RDF_DATASET_GRAPHS_MERGED"),
        };
      }
      await run(load, direct, new OWLOntologyLoaderConfiguration(java));
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

test("all range tests apply the membership observation, including predicate misses", async () => {
  await withReaders(async (load) => {
    for (const [p, expected] of [
      ["f", "OWLDataPropertyRangeAxiom"],
      ["p", "OWLObjectPropertyRangeAxiom"],
    ]) {
      const r = await load(":q :" + p + " xsd:string; rdfs:range :A .");
      expect(r.axioms.map((a) => a[0])).toContain(expected);
      expect(r.pending).toEqual([]);
    }
    for (const pair of [":A, xsd:string", "xsd:string, :A"]) {
      const r = await load(
        ":q rdfs:range " + pair + "; a owl:FunctionalProperty .",
        { maxAxioms: 3 },
      );
      expect(r.axioms).toEqual(
        expect.arrayContaining([
          dataRange("A"),
          dataRange("http://www.w3.org/2001/XMLSchema#string"),
          ["OWLFunctionalDataPropertyAxiom", dp("q"), []],
        ]),
      );
      expect(r.axioms).toHaveLength(3);
    }
  });
});

test("a rule annotation can use a punned predicate without overriding ordinary data roles", async () => {
  await withReaders(async (load) => {
    const head =
      extra +
      ":p a owl:AnnotationProperty, owl:DatatypeProperty . [] a swrl:Imp; :p ";
    for (const loadAnnotationAxioms of [true, false]) {
      const r = await load(head + '"x" .', {
        loadAnnotationAxioms,
        maxAxioms: 3,
      });
      expect(r.axioms).toHaveLength(3);
      expect(r.axioms.find((a) => a[0] === "SWRLRule")[3]).toMatchObject([
        [
          "OWLAnnotation",
          ["OWLAnnotationProperty", iri("p")],
          ["OWLLiteral", "x", "", expect.any(Array)],
          [],
        ],
      ]);
      await expect(
        load(head + ":o .", { loadAnnotationAxioms }),
      ).rejects.toMatchObject({
        code: "UNSUPPORTED_CONSTRUCT",
        construct: name("p"),
      });
    }
  });
});

test("an inverse in a chain uses the typed property reader at the member depth", async () => {
  await withReaders(async (load) => {
    const body = ":z owl:propertyChainAxiom (:p [owl:inverseOf :q]) .";
    const r = await load(body, { maxExpressionDepth: 2 });
    expect(r.axioms).toEqual([
      [
        "OWLSubPropertyChainOfAxiom",
        [op("p"), ["OWLObjectInverseOf", op("q")]],
        op("z"),
        [],
      ],
    ]);
    expect(r.pending).toEqual([]);
    await expect(load(body, { maxExpressionDepth: 1 })).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxExpressionDepth",
      observed: 2,
    });
  });
});
test.each([
  [
    "literal rest",
    'rdf:rest a owl:DatatypeProperty . :s rdf:rest "x" .',
    "OWLDataPropertyAssertionAxiom",
  ],
  [
    "unclaimed predicate",
    extra + "swrl:argument1 a owl:ObjectProperty . :x swrl:argument1 :y .",
    "OWLObjectPropertyAssertionAxiom",
  ],
  [
    "anonymous individual",
    extra + "swrl:Variable a owl:Class . _:x a swrl:Variable .",
    "OWLClassAssertionAxiom",
  ],
])(
  "%s remains an ordinary assertion with an enforceable axiom limit",
  async (_, body, kind) => {
    await withReaders(async (load) => {
      const r = await load(body, { maxAxioms: 2 });
      expect(r.axioms).toHaveLength(2);
      expect(r.axioms.map((a) => a[0])).toContain(kind);
      expect(r.pending).toEqual([]);
      await expect(load(body, { maxAxioms: 1 })).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
      });
    });
  },
);

test("SWRL claims normalized aliases once without losing source occurrences", async () => {
  await withReaders(async (load) => {
    for (const type of ["a", "daml:type"]) {
      const r = await load(
        extra + "[] " + type + ' swrl:Imp; daml:label "x"; rdfs:label "x" .',
      );
      expect(r.count).toBe(3);
      expect(r.axioms).toHaveLength(1);
      expect(r.axioms[0][0]).toBe("SWRLRule");
      expect(r.axioms[0][3]).toHaveLength(1);
      expect(r.pending).toEqual([]);
    }
  });
});
test("both reader entries see the same authored qualifiers in diagnostics", async () => {
  await withReaders(async (load) => {
    for (const [iri, slot, expected] of [
      [":A", "onDataRange", "data"],
      ["xsd:string", "onClass", "object"],
    ]) {
      const body =
        ":q a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range " +
        iri +
        " . :z owl:" +
        slot +
        " " +
        iri +
        " .";
      for (const route of ["direct", "manager"])
        for (const transport of ["string", "stream"]) {
          const r = await load(body, {}, route, transport);
          expect(r.diagnostics).toContainEqual(
            expect.objectContaining({
              code: "RDF_PROPERTY_CATEGORY_PUNNING",
              resolvedCategory: expected,
              evidence: "range",
            }),
          );
        }
    }
  });
});
test("a leading digit changes the Java namespace of the annotation predicate", async () => {
  await withReaders(async (load) => {
    const r = await load(":C a owl:Class; xsd:1note :o .");
    expect(r.axioms.map((a) => a[0])).toContain("OWLAnnotationAssertionAxiom");
    expect(r.pending).toEqual([]);
  });
});
test("an intermediate DataRange marker cannot grow the pending root", async () => {
  await withReaders(async (load) => {
    const base = traversalCases
      .find((e) => e.id === "J10-none")
      .text.slice(prefixes.length);
    const a = await load(base.trimEnd()),
      b = await load(
        base + ":q a <http://www.w3.org/2006/12/owl2#DataRange> .",
      );
    expect(b.count).toBe(a.count + 1);
    expect(b.axioms).toEqual(a.axioms);
    expect(b.axioms).toHaveLength(12);
    expect(b.pending).toEqual(a.pending);
    expect(b.pending).toHaveLength(1);
  });
});
test("the spelling of a foreign blank never identifies a built-in type", async () => {
  await withReaders(async (_, direct, config) => {
    const { rdfDataFactory: f, rdfDatasetFactory } =
      await import("../rdfjs/environment.js");
    for (const label of [owl + "ObjectProperty", "plain"]) {
      const q = f.quad(
        f.namedNode(name("q")),
        f.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
        f.blankNode(label),
      );
      await expect(
        direct(rdfDatasetFactory.dataset([q]), config),
      ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
    }
  });
});
test("the subject of an undeclared resource annotation must qualify for recovery", async () => {
  await withReaders(async (load) => {
    for (const [body, warn] of [
      [":C a owl:Class; :note :target, :other .", true],
      [":C :note :target; a owl:Class .", true],
      [":C a owl:NamedIndividual; :note :target .", false],
    ]) {
      for (const loadAnnotationAxioms of [true, false]) {
        const r = await load(body, { loadAnnotationAxioms });
        expect(
          r.diagnostics.filter(
            (d) => d.code === "RDF_UNDECLARED_ANNOTATION_PROPERTY",
          ),
        ).toHaveLength(warn ? 1 : 0);
      }
    }
  });
});
test("an authored legacy type can require a warning even after consumption", async () => {
  await withReaders(async (load) => {
    const a = await load(":C a rdfs:Class .");
    expect(a.axioms).toContainEqual(typed(["OWLClass", iri("C")]));
    expect(a.diagnostics).toContainEqual(
      expect.objectContaining({ code: "RDF_RDFS_CLASS", iri: name("C") }),
    );
    const b = await load(":p a rdf:Property; rdfs:range xsd:string .");
    expect(b.pending).toEqual([]);
    expect(b.diagnostics.map((d) => d.code)).not.toContain(
      "RDF_UNCONSUMED_OWL_TRIPLE",
    );
    expect(b.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "RDF_UNTYPED_PROPERTY",
        iri: name("p"),
        resolvedCategory: "data",
      }),
    );
  });
});
