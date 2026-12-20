import { expect, jest, test } from "@jest/globals";
import {
  IRI,
  OWLDocumentFormats,
  OWLManager,
  StringDocumentSource,
  StringDocumentTarget,
} from "../../index.js";
import { RdfToOwlTranslator } from "../mapping/rdfToOwlTranslator.js";
import { CompactRdfGraph } from "../rdfjs/compactRdfGraph.js";
import { createTurtleSyntaxAdapter } from "../parsing/rdf/n3SyntaxAdapter.js";

const formats = [OWLDocumentFormats.TURTLE, OWLDocumentFormats.RDF_XML];
const observeProof = () => {
  const prototype = RdfToOwlTranslator.prototype;
  const prepare = prototype.prepare;
  const reconstructions = [];
  const preparations = jest
    .spyOn(prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      reconstructions.push(jest.spyOn(prepared, "reconstruct"));
      return prepared;
    });
  return {
    signature() {
      return reconstructions[0].mock.calls[0][3];
    },
    async result() {
      expect(preparations).toHaveBeenCalledTimes(1);
      expect(reconstructions).toHaveLength(1);
      expect(reconstructions[0]).toHaveBeenCalledTimes(1);
      return reconstructions[0].mock.results[0].value;
    },
    restore() {
      for (const reconstruction of reconstructions)
        reconstruction.mockRestore();
      preparations.mockRestore();
    },
  };
};

for (const format of formats)
  test.each([
    ["without subproperty axioms", ""],
    [
      "with a subproperty component",
      `SubAnnotationPropertyOf(<urn:lookup:tag> <urn:lookup:group>)
     SubAnnotationPropertyOf(<urn:lookup:leaf> <urn:lookup:tag>)
     SubAnnotationPropertyOf(<urn:lookup:other> <urn:lookup:parent>)
     AnnotationAssertion(<urn:lookup:ref> <urn:lookup:subject> <urn:lookup:tag>)`,
    ],
  ])(
    "Java " + format.key + " limits incoming lookups %s",
    async (_name, axioms) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(
          `Ontology(
        Declaration(AnnotationProperty(<urn:lookup:tag>))
        ${axioms}
        DLSafeRule(Annotation(<urn:lookup:tag> "value") Body() Head()))`,
          { format: OWLDocumentFormats.FUNCTIONAL },
        ),
      );
      const proof = observeProof();
      const matches = [];
      const match = CompactRdfGraph.prototype.match;
      const spy = jest
        .spyOn(CompactRdfGraph.prototype, "match")
        .mockImplementation(function (subject, predicate, object, graph) {
          const result = match.call(this, subject, predicate, object, graph);
          if (!subject && object?.value.startsWith("urn:lookup:"))
            matches.push([predicate?.value, object.value, result.size]);
          return result;
        });
      try {
        await manager.saveOntology(
          ontology,
          format,
          new StringDocumentTarget(),
        );
        const result = await proof.result();
        expect(
          result.ontology.containsAxiom(
            [...ontology.getAxiomsByType("SWRLRule")][0],
          ),
        ).toBe(true);
      } finally {
        proof.restore();
        spy.mockRestore();
      }
      expect(matches).toEqual([]);
    },
  );

test.each(formats)(
  "Java $key freezes both paths to a shared imported rule property before save",
  async (format) => {
    const calls = [];
    const owner = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
      iriMappers: [
        {
          getDocumentIRI(iri) {
            calls.push(["map", iri.value]);
            return iri;
          },
        },
      ],
      documentLoader: {
        authorize(iri) {
          calls.push(["authorize", iri.value]);
          return true;
        },
        load(iri) {
          calls.push(["load", iri.value]);
          const edge =
            iri.value === "urn:lookup:shared"
              ? ""
              : "Import(<urn:lookup:shared>)";
          return new StringDocumentSource(`Ontology(<${iri.value}> ${edge})`, {
            format: OWLDocumentFormats.FUNCTIONAL,
            documentIRI: iri,
          });
        },
      },
    });
    const root = await owner.loadOntologyFromOntologyDocument(
      new StringDocumentSource(
        `Ontology(<urn:lookup:root>
      Import(<urn:lookup:left>) Import(<urn:lookup:right>)
      DLSafeRule(Annotation(<urn:lookup:tag> "value") Body() Head()))`,
        { format: OWLDocumentFormats.FUNCTIONAL },
      ),
      { remoteImports: true, missingImportHandling: "throw" },
    );
    const closure = owner.importsClosure(root);
    expect(closure).toHaveLength(4);
    const shared = closure.find(
      (o) => o.getOntologyID().ontologyIRI.value === "urn:lookup:shared",
    );
    expect(calls.filter(([kind]) => kind === "load")).toHaveLength(3);
    const originalCalls = [...calls];
    const factory = owner.getOWLDataFactory();
    const declaration = factory.getOWLDeclarationAxiom(
      factory.getOWLDataProperty(IRI.create("urn:lookup:tag")),
    );
    const target = new StringDocumentTarget();
    const [rule] = root.getAxiomsByType("SWRLRule");
    const proof = observeProof();
    try {
      const save = owner.saveOntology(root, format, target);
      owner.addAxiom(shared, declaration);
      expect(shared.containsAxiom(declaration)).toBe(true);
      await save;
      const { ontology } = await proof.result();
      expect(ontology.containsAxiom(rule)).toBe(true);
      expect(target.toString()).toContain("value");
    } finally {
      proof.restore();
    }
    const refused = new StringDocumentTarget();
    const nextProof = observeProof();
    try {
      const next = owner.saveOntology(root, format, refused);
      owner.removeAxiom(shared, declaration);
      expect(shared.containsAxiom(declaration)).toBe(false);
      await expect(next).rejects.toMatchObject({
        reason: "ONTOLOGY_NOT_REPRESENTABLE",
      });
      const { ontology } = await nextProof.result();
      expect(ontology.containsAxiom(rule)).toBe(false);
    } finally {
      nextProof.restore();
    }
    expect(refused.toString()).toBe("");
    expect(calls).toEqual(originalCalls);
  },
);

test.each(formats)(
  "Java $key verifies a growing rule collection in one pair of passes",
  async (format) => {
    const visits = jest.spyOn(CompactRdfGraph.prototype, "javaEvents");
    try {
      const sizes = [];
      for (const n of [32, 64, 128]) {
        const owner = OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
        });
        const body = Array.from(
          { length: n },
          (_, i) =>
            `DLSafeRule(Annotation(<urn:lookup:tag> "${i}") Body() Head())`,
        ).join(" ");
        const ontology = await owner.loadOntologyFromOntologyDocument(
          new StringDocumentSource(`Ontology(${body})`, {
            format: OWLDocumentFormats.FUNCTIONAL,
          }),
        );
        const proof = observeProof();
        visits.mockClear();
        try {
          await owner.saveOntology(
            ontology,
            format,
            new StringDocumentTarget(),
          );
          const result = await proof.result();
          expect(result.ontology.getAxiomsByType("SWRLRule").size).toBe(n);
          expect(visits).toHaveBeenCalledTimes(2);
          sizes.push(result.context.loaderMetaData.getTripleCount());
        } finally {
          proof.restore();
        }
      }
      expect(sizes[0]).toBeGreaterThanOrEqual(32);
      expect(sizes[2]).toBeLessThanOrEqual(4.5 * sizes[0]);
    } finally {
      visits.mockRestore();
    }
  },
);

test("a captured import cannot type an earlier subproperty link retroactively", async () => {
  const owner = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const load = (body) =>
    owner.loadOntologyFromOntologyDocument(
      new StringDocumentSource(body, { format: OWLDocumentFormats.FUNCTIONAL }),
    );
  await load(
    "Ontology(<urn:lookup:library> Declaration(ObjectProperty(<urn:lookup:super>)))",
  );
  const root = await load(
    'Ontology(<urn:lookup:root> Import(<urn:lookup:library>) DLSafeRule(Annotation(<urn:lookup:tag> "value") Body() Head()))',
  );
  const proof = observeProof(),
    target = new StringDocumentTarget();
  let signature;
  try {
    await owner.saveOntology(root, OWLDocumentFormats.TURTLE, target);
    await proof.result();
    signature = proof.signature();
  } finally {
    proof.restore();
  }
  expect(typeof signature).toBe("function");
  const out = target.toString(),
    link =
      "<urn:lookup:tag> <http://www.w3.org/2000/01/rdf-schema#subPropertyOf> <urn:lookup:super> .\n";
  const configuration = owner
    .getOntologyLoaderConfiguration()
    .setStrict(false)
    .withFormat(OWLDocumentFormats.TURTLE);
  for (const [text, labels] of [
    [link + out, 1],
    [out + link, 0],
  ]) {
    const { dataset } = await createTurtleSyntaxAdapter().parse(
      new StringDocumentSource(text),
      configuration,
    );
    const prepared = await new RdfToOwlTranslator().prepare(
      dataset,
      { configuration },
      true,
    );
    try {
      const { ontology } = await prepared.reconstruct([], [], false, signature);
      const [rule] = ontology.getAxiomsByType("SWRLRule");
      expect(rule.annotations).toHaveLength(labels);
    } finally {
      prepared.dispose();
    }
  }
});
