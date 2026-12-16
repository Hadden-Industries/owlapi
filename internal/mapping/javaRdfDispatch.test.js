import { expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";
import {
  RDF_NAMESPACE,
  RDF_VOCABULARY as rdf,
  OWL_VOCABULARY as owl,
  OWL_NAMESPACE as ns,
  XSD_VOCABULARY as xsd,
} from "../rdfjs/vocabulary.js";

const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const path = "../behavior/javaRdfTraversal.js";
const name = (s) => (s.includes(":") ? s : "urn:roles:" + s);
const iri = (x) => ["IRI", name(x)];
const entity = (kind, x) => ["OWL" + kind, iri(x)];
const ax = (kind, ...members) => ["OWL" + kind + "Axiom", ...members, []];
const declaration = (kind, x) => ax("Declaration", entity(kind, x));
const literal = (text, dt = xsd.string) => [
  "OWLLiteral",
  text,
  "",
  entity("Datatype", dt),
];
const ind = (x) => entity("NamedIndividual", x);
const op = (x) => entity("ObjectProperty", x);
const ap = (x) => entity("AnnotationProperty", x);
const dp = (x) => entity("DataProperty", x);
const cls = (x) => entity("Class", x);

async function candidate(run) {
  jest.unstable_mockModule(path, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { traversalInventory, traversalSource } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      const { observeDirect } =
        await import("../../util/owlapi-reference/java-traversal-direct.mjs");
      const { OWLDataFactory, OWLOntologyLoaderConfiguration } =
        await import("../../index.js");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      const { JavaRdfPending } = await import("./javaRdfPending.js");
      const inputs = (body) =>
        traversalInventory([
          { id: "dispatch", format: "turtle", text: prefixes + body + "\n" },
        ]);
      const observe = async (body, inspect) => {
        for (const entry of inputs(body).filter(
          (e) => e.request.format === "turtle" && e.mode !== "default",
        )) {
          const row = await observeDirect(entry);
          expect(row.failure).toBeNull();
          await inspect(row, entry.request.loadAnnotationAxioms);
        }
      };
      const limited = async (body, values) => {
        const source = traversalSource(
          inputs(body)[0].request,
          "stream",
          [7],
          [],
        );
        const configuration = new OWLOntologyLoaderConfiguration({
          ...java,
          ...values,
        });
        const { dataset } = await createTurtleSyntaxAdapter().parse(
          source,
          configuration,
        );
        const translator = new RdfToOwlTranslator({
          dataFactory: new OWLDataFactory(java),
        });
        try {
          return await translator.translate(dataset, { configuration });
        } finally {
          dataset.release();
        }
      };
      await run({ observe, limited, OWLDataFactory, JavaRdfPending });
    });
  } finally {
    jest.unstable_unmockModule(path);
  }
}

test("a deferred built-in class assertion establishes its class before range classification", async () => {
  await candidate(async ({ observe, limited }) => {
    await observe(
      ":i a xsd:string . :q rdfs:range xsd:string; a owl:FunctionalProperty .",
      (row) => {
        expect(row.axioms).toEqual(
          expect.arrayContaining([
            ax("ClassAssertion", cls(xsd.string), ind("i")),
            ax("ObjectPropertyRange", op("q"), cls(xsd.string)),
            ax("FunctionalObjectProperty", op("q")),
          ]),
        );
        expect(row.axioms).toHaveLength(3);
        expect(row.unparsed).toEqual([]);
      },
    );
    await expect(
      limited(":i a owl:Nothing .", { maxAxioms: 0 }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxAxioms",
      limit: 0,
    });
  });
});

test("legacy type actions consume their marker without growing the pending root", async () => {
  const base = traversalCases
    .find((e) => e.id === "J10-none")
    .text.slice(prefixes.length);
  await candidate(async ({ observe }) => {
    for (const marker of [
      "OntologyProperty",
      "DeprecatedProperty",
      "DeprecatedClass",
    ]) {
      await observe(base + ":n a owl:" + marker + " .", (r, load) => {
        const declarationOnly = marker === "OntologyProperty";
        const expected = declarationOnly
          ? declaration("AnnotationProperty", "n")
          : ax(
              "AnnotationAssertion",
              ap(owl.deprecated),
              iri("n"),
              literal("true", xsd.boolean),
            );
        expect(r.axioms).toHaveLength(12 + Number(declarationOnly || load));
        if (declarationOnly || load) expect(r.axioms).toContainEqual(expected);
        expect(r.unparsed).toHaveLength(1);
        expect(r.unparsed[0].object.value).toBe(owl.FunctionalProperty);
      });
    }
  });
});

test("streamed SWRL markers do not change the order of pending functional and chain visits", async () => {
  const base = traversalCases
    .find((e) => e.id === "J10-none")
    .text.slice(prefixes.length);
  const rule = "<http://www.w3.org/2003/11/swrl#";
  await candidate(async ({ observe }) => {
    await observe(
      base + ":v a " + rule + "Variable> . [] a " + rule + "Imp> .",
      (row) => {
        expect(row.axioms.map((a) => a[0])).toContain("SWRLRule");
        expect(row.axioms).not.toContainEqual(
          ax("FunctionalObjectProperty", op("q")),
        );
        expect(row.unparsed.map((e) => e.subject.value)).toEqual([name("q")]);
      },
    );
  });
});

test("ordinary literal and resource readers see reserved predicates skipped by general assertions", async () => {
  await candidate(async ({ observe, limited }) => {
    const text = 'rdf:type a owl:DatatypeProperty . :i a "catalog" .';
    await observe(text, (r) => {
      expect(r.axioms).toContainEqual(
        ax("DataPropertyAssertion", dp(rdf.type), ind("i"), literal("catalog")),
      );
      expect(r.unparsed).toEqual([]);
    });
    await expect(
      limited(text, { maxAxioms: 1, loadAnnotationAxioms: false }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxAxioms",
      limit: 1,
    });
    await observe("rdf:value a owl:ObjectProperty . :i rdf:value :j .", (r) => {
      expect(r.axioms).toContainEqual(
        ax(
          "ObjectPropertyAssertion",
          op(RDF_NAMESPACE + "value"),
          ind("i"),
          ind("j"),
        ),
      );
      expect(r.unparsed).toEqual([]);
    });
  });
});

test("literal membership uses Java values before dispatch, retaining the first authored event", async () => {
  await candidate(async ({ limited, OWLDataFactory, JavaRdfPending }) => {
    const calls = jest.spyOn(
      OWLDataFactory.prototype,
      "getOWLDataPropertyAssertionAxiom",
    );
    const add = JavaRdfPending.prototype.add,
      retained = [];
    const spy = jest
      .spyOn(JavaRdfPending.prototype, "add")
      .mockImplementation(function (e, ...args) {
        const first = add.call(this, e, ...args);
        if (e.predicate.term.value === name("p"))
          retained.push(first.quad.object.value);
        return first;
      });
    try {
      const { ontology } = await limited(
        ':p a owl:DatatypeProperty . :s :p "1"^^xsd:boolean, "true"^^xsd:boolean .',
        { maxAxioms: 2 },
      );
      expect(ontology.getAxioms().size).toBe(2);
      expect(calls).toHaveBeenCalledTimes(1);
      expect(retained).toEqual(["1", "1"]);
    } finally {
      spy.mockRestore();
      calls.mockRestore();
    }
  });
});

test("metadata normalizes an alias while the warning retains the first original spelling", async () => {
  await candidate(async ({ observe, limited }) => {
    const body = ":q a owl:FunctionalObjectProperty, owl:FunctionalProperty .";
    await observe(body, (row) => {
      expect(row.unparsed).toHaveLength(1);
      expect(row.unparsed[0].object.value).toBe(owl.FunctionalProperty);
      expect(
        row.diagnostics.filter((d) => d.code === "RDF_UNCONSUMED_OWL_TRIPLE"),
      ).toEqual([
        expect.objectContaining({
          object: ns + "FunctionalObjectProperty",
          quad: expect.objectContaining({
            object: {
              termType: "NamedNode",
              value: ns + "FunctionalObjectProperty",
            },
          }),
        }),
      ]);
    });
    const { context } = await limited(body, { collectWarnings: false });
    expect(context.loaderMetaData.getUnparsedTriples()).toHaveLength(1);
    expect(
      context.diagnostics.some((d) => d.code === "RDF_UNCONSUMED_OWL_TRIPLE"),
    ).toBe(false);
  });
});

test("literal fallback diagnostics are independent of annotation publication", async () => {
  await candidate(async ({ observe, limited }) => {
    for (const [text, code] of [
      [
        ':q a owl:ObjectProperty . :i :q "foo" .',
        "RDF_OWL_FULL_OBJECT_PROPERTY_LITERAL",
      ],
      [':i :q "foo", "bar" .', "RDF_UNDECLARED_ANNOTATION_PROPERTY"],
    ]) {
      await observe(text, (row, load) => {
        const warnings = row.diagnostics.filter((d) => d.code === code);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toMatchObject({
          severity: "warning",
          ...(code.startsWith("RDF_OWL_FULL")
            ? { predicate: name("q"), object: "foo", subject: name("i") }
            : { iri: name("q") }),
        });
        expect(
          row.axioms.some((a) => a[0] === "OWLAnnotationAssertionAxiom"),
        ).toBe(load);
      });
      const { context } = await limited(text, { collectWarnings: false });
      expect(context.diagnostics.some((d) => d.code === code)).toBe(false);
    }
  });
});
