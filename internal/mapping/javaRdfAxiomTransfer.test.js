import { afterAll, afterEach, expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
const {
  IRI,
  OWLDataFactory,
  OWLDocumentFormats,
  OWLManager,
  OWLOntologyLoaderConfiguration,
  StringDocumentSource,
} = await import("../../index.js");
const { traversalInventory, traversalSource } =
  await import("../../util/owlapi-reference/java-traversal-observation.mjs");
const { OntologyState } = await import("../model/ontologyState.js");
const { traceManagerIndex } =
  await import("../../util/owlapi-reference/java-traversal-effects.mjs");
const { OWLParserRegistry } = await import("../parsing/parserRegistry.js");
const { nTriplesParserDescriptor } =
  await import("../parsing/ntriples/descriptor.js");
const { turtleParserDescriptor } =
  await import("../parsing/turtle/descriptor.js");
const { publishRdfTranslation, registerOntologyBuildReceiver } =
  await import("../parsing/rdf/rdfDocumentPreparation.js");
const { createTurtleSyntaxAdapter } =
  await import("../parsing/rdf/n3SyntaxAdapter.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { CompactRdfGraph } = await import("../rdfjs/compactRdfGraph.js");
afterEach(() => jest.restoreAllMocks());
afterAll(() => jest.unstable_unmockModule(seam));

const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const format = OWLDocumentFormats.TURTLE;
const text = (id) => traversalCases.find((fixture) => fixture.id === id).text;
const source = (id) => new StringDocumentSource(text(id), { format });
const tuples = (axioms) => [...axioms].map((a) => a.toStructuralTuple());

// Observe the actual manager draft before the native path takes the table.
// The individual path must visit each survivor exactly once even if the draft
// would silently deduplicate a second identical addition.
function observeDelivery() {
  const proto = Object.getPrototypeOf(
    new OntologyState().createMutationDraft(),
  );
  const accept = proto.stageBuiltAxioms;
  const batches = [];
  jest.spyOn(proto, "stageBuiltAxioms").mockImplementation(function (buffer) {
    batches.push(tuples(buffer));
    return accept.call(this, buffer);
  });
  const individual = jest.spyOn(proto, "stageAxiomAddition");
  return () => ({
    batches,
    individual: individual.mock.calls.map(([a]) => a.toStructuralTuple()),
  });
}

const refusal = {
  name: "OWLSyntaxError",
  code: "OWL_SYNTAX_ERROR",
  phase: "reconstruction",
  subject: "urn:roles:a",
  predicate: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
  object: "http://www.w3.org/2002/07/owl#Axiom",
  cause: { message: "no axiom added yet by the consumer" },
};

const detachedWorkCases = [];
for (const managed of [false, true])
  for (const transport of ["string", "stream"])
    for (const asserted of [false, true])
      detachedWorkCases.push({ managed, transport, asserted });

test.each(detachedWorkCases)(
  "detached chain matching grows linearly (manager $managed, $transport, asserted $asserted)",
  async ({ managed, transport, asserted }) => {
    const lookup = jest.spyOn(CompactRdfGraph.prototype, "termId");
    const counts = [];
    for (const width of [32, 64, 128]) {
      const tail = `_:tail rdf:first :q; rdf:rest (${Array(width).fill(":p").join(" ")}) . `;
      const base = asserted
        ? ":z owl:propertyChainAxiom [rdf:first :distinct; rdf:rest _:tail] . "
        : "";
      const reifiers = Array.from(
        { length: width },
        (_, index) =>
          `_:r${index} a owl:Axiom; owl:annotatedSource :z; owl:annotatedProperty owl:propertyChainAxiom; owl:annotatedTarget [rdf:first :q; rdf:rest _:tail]; rdfs:label "hi" . `,
      ).join("");
      const [entry] = traversalInventory(
        [
          {
            id: "detached-chain-work",
            format: "turtle",
            text: prefixes + tail + base + reifiers,
          },
        ],
        [7],
      ).filter(
        ({ request, mode, transport: form }) =>
          request.format === "turtle" &&
          mode === "compatible" &&
          form === transport,
      );
      const document = traversalSource(entry.request, transport, [7], []);
      const options = {
        ...java,
        parsingMode: "compatible",
        collectWarnings: false,
      };
      lookup.mockClear();
      let axiomValues, metadata;
      if (managed) {
        const owner = OWLManager.createOWLOntologyManager(java);
        const loaded = await owner.loadOntologyGraphFromOntologyDocument(
          document,
          options,
        );
        axiomValues = tuples(loaded.ontology.getAxioms());
        metadata = owner
          .getOntologyFormat(loaded.ontology)
          .getOntologyLoaderMetaData();
      } else {
        const configuration = new OWLOntologyLoaderConfiguration(options);
        const parsed = await createTurtleSyntaxAdapter().parse(
          document,
          configuration,
        );
        try {
          const result = await new RdfToOwlTranslator({
            dataFactory: new OWLDataFactory(java),
          }).translate(parsed.dataset, { configuration });
          axiomValues = tuples(result.ontology.getAxioms());
          metadata = result.context.loaderMetaData;
        } finally {
          parsed.dataset.release();
        }
      }
      counts.push(lookup.mock.calls.length);
      expect(metadata.getUnparsedTriples()).toHaveLength(5 * width);
      const property = (name) => [
        "OWLObjectProperty",
        ["IRI", `urn:roles:${name}`],
      ];
      expect(axiomValues).toEqual(
        asserted
          ? [
              [
                "OWLSubPropertyChainOfAxiom",
                [
                  property("distinct"),
                  property("q"),
                  ...Array(width).fill(property("p")),
                ],
                property("z"),
                [],
              ],
            ]
          : [],
      );
    }
    expect(counts[1]).toBeLessThan(2.2 * counts[0]);
    expect(counts[2]).toBeLessThan(2.2 * counts[1]);
  },
);

test.each([false, true])(
  "cancellation wins before admitting an ordinary supplied-factory result (manager %s)",
  async (managed) => {
    const controller = new AbortController();
    const reason = new Error("cancel after object equivalence construction");
    const calls = [];
    class AbortingFactory extends OWLDataFactory {
      getOWLEquivalentObjectPropertiesAxiom(...args) {
        calls.push("object");
        const axiom = super.getOWLEquivalentObjectPropertiesAxiom(...args);
        controller.abort(reason);
        return axiom;
      }
      getOWLEquivalentDataPropertiesAxiom(...args) {
        calls.push("data");
        return super.getOWLEquivalentDataPropertiesAxiom(...args);
      }
    }
    const dataFactory = new AbortingFactory(java);
    const input = new StringDocumentSource(
      prefixes +
        ':p a owl:ObjectProperty, owl:DatatypeProperty . :q a owl:ObjectProperty, owl:DatatypeProperty . :p owl:equivalentProperty :q . _:a a owl:Axiom; owl:annotatedSource :p; owl:annotatedProperty owl:equivalentProperty; owl:annotatedTarget :q; rdfs:label "hi" .',
      { format },
    );
    const options = {
      ...java,
      parsingMode: "compatible",
      maxAxioms: 5,
      signal: controller.signal,
    };
    if (managed) {
      const owner = OWLManager.createOWLOntologyManager({
        ...java,
        dataFactory,
      });
      const index = traceManagerIndex(owner);
      await expect(
        owner.loadOntologyFromOntologyDocument(input, options),
      ).rejects.toBe(reason);
      expect(index.ontologies()).toEqual([]);
    } else {
      const configuration = new OWLOntologyLoaderConfiguration(options);
      const { dataset } = await createTurtleSyntaxAdapter().parse(
        input,
        configuration,
      );
      try {
        await expect(
          new RdfToOwlTranslator({ dataFactory }).translate(dataset, {
            configuration,
          }),
        ).rejects.toBe(reason);
      } finally {
        dataset.release();
      }
    }
    expect(calls).toEqual(["object"]);
  },
);

test("E6 fails during reconstruction without retrying another eligible parser or borrowing a previous addition", async () => {
  const fallback = jest.fn(() => ({ parse() {} }));
  const registry = new OWLParserRegistry([
    turtleParserDescriptor,
    { ...nTriplesParserDescriptor, createParser: fallback },
  ]);
  const manager = OWLManager.createOWLOntologyManager({ ...java, registry });
  const index = traceManagerIndex(manager);
  const prior = await manager.loadOntologyFromOntologyDocument(
    source("E6-no-label"),
  );
  const retained = tuples(prior.getAxioms());
  expect(retained).toHaveLength(2);
  const selection = jest.spyOn(
    OWLParserRegistry.prototype,
    "resolveCandidates",
  );
  const prepare = RdfToOwlTranslator.prototype.prepare;
  let reconstruct;
  jest
    .spyOn(RdfToOwlTranslator.prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      reconstruct = jest.spyOn(prepared, "reconstruct");
      return prepared;
    });
  const delivered = observeDelivery();
  // Neither format nor MIME type may filter the second parser out.
  const loading = manager.loadOntologyFromOntologyDocument(
    new StringDocumentSource(text("E6-label")),
  );
  await expect(loading).rejects.toMatchObject(refusal);
  expect(selection).toHaveBeenCalledTimes(1);
  expect(
    selection.mock.results[0].value.map(({ descriptor, eligible }) => [
      descriptor.id,
      eligible,
    ]),
  ).toEqual([
    ["turtle", true],
    ["ntriples", true],
  ]);
  expect(reconstruct).toHaveBeenCalledTimes(1);
  await expect(reconstruct.mock.results[0].value).rejects.toBe(
    await loading.catch((error) => error),
  );
  expect(fallback).not.toHaveBeenCalled();
  expect(delivered()).toEqual({ batches: [], individual: [] });
  expect(index.ontologies()).toHaveLength(1);
  expect(index.ontologies()[0]).toBe(prior);
  expect(tuples(prior.getAxioms())).toEqual(retained);
});

test("the reconstruction refusal retains a supplied reifier marker position", async () => {
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    format,
    sourceLocations: true,
  });
  const offset = text("E6-label").indexOf(":a a owl:Axiom");
  const location = {
    line: 6,
    column: offset - text("E6-label").lastIndexOf("\n", offset),
    offset,
  };
  // Supply the optional provider location without changing parser allocations.
  const add = CompactRdfGraph.prototype.add;
  jest
    .spyOn(CompactRdfGraph.prototype, "add")
    .mockImplementation(function (quad, original) {
      return add.call(
        this,
        quad,
        quad.object.value === refusal.object
          ? { ...original, sourceLocation: location }
          : original,
      );
    });
  const { dataset } = await createTurtleSyntaxAdapter().parse(
    source("E6-label"),
    configuration,
  );
  try {
    const translator = new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory(java),
    });
    const prepared = await translator.prepare(dataset, {
      configuration,
    });
    await expect(prepared.reconstruct([])).rejects.toMatchObject({
      ...refusal,
      ...location,
    });
  } finally {
    dataset.release();
  }
});

class SuppliedFactory extends OWLDataFactory {}

function expectedSurvivors(id) {
  const df = new OWLDataFactory(java);
  const iri = (name) => IRI.create("urn:roles:" + name);
  const op = (name) => df.getOWLObjectProperty(iri(name));
  const q = op("q");
  const label = df.getOWLAnnotation(df.getRDFSLabel(), df.getOWLLiteral("hi"));
  if (id === "J6")
    return tuples([
      df.getOWLSubPropertyChainOfAxiom([q, op("p")], op("z"), [label]),
      df.getOWLFunctionalObjectPropertyAxiom(q),
    ]);
  const data = df.getOWLDataProperty(iri("q"));
  return tuples([
    df.getOWLDeclarationAxiom(op("r")),
    df.getOWLDeclarationAxiom(data),
    df.getOWLDisjointObjectPropertiesAxiom([q, op("r")]),
    df.getOWLFunctionalDataPropertyAxiom(data, [label]),
  ]);
}

for (const Factory of [OWLDataFactory, SuppliedFactory]) {
  const native = Factory === OWLDataFactory;
  test.each([
    ["J6", 2],
    ["J8", 4],
  ])(
    Factory.name + " transfers %s survivors at cap %i and nothing one lower",
    async (id, cap) => {
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        dataFactory: new Factory(java),
      });
      const index = traceManagerIndex(manager);
      const delivered = observeDelivery();
      await expect(
        manager.loadOntologyFromOntologyDocument(source(id), {
          maxAxioms: cap - 1,
        }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: cap - 1,
      });
      expect(delivered()).toEqual({ batches: [], individual: [] });
      expect(index.ontologies()).toEqual([]);
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(id),
        { maxAxioms: cap },
      );
      const survivors = tuples(ontology.getAxioms());
      expect(survivors).toHaveLength(cap);
      expect(survivors).toEqual(expect.arrayContaining(expectedSurvivors(id)));
      expect(delivered()).toEqual(
        native
          ? { batches: [survivors], individual: [] }
          : { batches: [], individual: survivors },
      );
    },
  );

  test(
    Factory.name +
      " rechecks cancellation across the import await before accepting J6",
    async () => {
      const controller = new AbortController();
      const reason = new Error("cancel during import handoff");
      const configuration = new OWLOntologyLoaderConfiguration({
        ...java,
        format,
        maxAxioms: 2,
        signal: controller.signal,
      });
      const { dataset } = await createTurtleSyntaxAdapter().parse(
        source("J6"),
        configuration,
      );
      try {
        const translator = new RdfToOwlTranslator({
          dataFactory: new Factory(java),
        });
        const prepared = await translator.prepare(
          dataset,
          { configuration },
          true,
        );
        const result = await prepared.reconstruct([], undefined, true);
        expect(result.ontology.getAxioms().size).toBe(2);
        expect(Boolean(result.buildBuffer)).toBe(native);
        const receive = jest.fn();
        const transaction = {
          setOntologyID: jest.fn(),
          addAnnotations: jest.fn(),
          addImportsDeclarations: jest.fn(async () => {
            await Promise.resolve();
            controller.abort(reason);
          }),
          addAxioms: jest.fn(),
          addDiagnostic: jest.fn(),
        };
        registerOntologyBuildReceiver(transaction, receive);
        await expect(publishRdfTranslation(result, transaction)).rejects.toBe(
          reason,
        );
        expect(transaction.addImportsDeclarations).toHaveBeenCalledTimes(1);
        expect(receive).not.toHaveBeenCalled();
        expect(transaction.addAxioms).not.toHaveBeenCalled();
      } finally {
        dataset.release();
      }
    },
  );
}
