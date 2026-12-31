import { summarizeParserProgram } from "./owlapi-reference/comparison-statistics.mjs";
import { jest } from "@jest/globals";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { readFile } from "node:fs/promises";
import { IRI, OWLDataFactory, OWLOntology } from "../model/index.js";
import { RdfToOwlTranslator } from "../internal/mapping/rdfToOwlTranslator.js";
import {
  rdfDataFactory,
  rdfDatasetFactory,
} from "../internal/rdfjs/environment.js";
import {
  setupOwlToRdf,
  setupParserProgram as forward,
} from "./benchmark-owlapi-owl-to-rdf.mjs";
import {
  setupRdfToOwl,
  setupParserProgram as reverse,
} from "./benchmark-owlapi-rdf-to-owl.mjs";
import { selectPrograms } from "./owlapi-reference/comparison-format-performance.mjs";
import { sha256 } from "./owlapi-reference/comparison-evidence.mjs";
import { SAMPLE_INTERVAL_MS, runParserProgram } from "./benchmarkSampling.mjs";

afterEach(() => jest.restoreAllMocks());

const fixtures = {
  declarations: { size: 5 },
  list: { size: 8 },
  depth: { size: 3 },
};

it("binds both format worker fingerprints to the native translation workloads", async () => {
  expect(forward).toBe(setupOwlToRdf);
  expect(reverse).toBe(setupRdfToOwl);
  const input = ["owl-to-rdf", "rdf-to-owl"];
  const programs = await selectPrograms({ input });
  for (const [index, setup] of [forward, reverse].entries()) {
    const { definition } = programs[index];
    const worker = new URL(
      `./benchmark-owlapi-${input[index]}.mjs`,
      import.meta.url,
    );
    expect(definition.workerSha256).toBe(sha256(await readFile(worker)));
    const { workloads } = setup({ makeFixtures: () => fixtures });
    expect(workloads.map(({ id }) => id)).toEqual(definition.resultIds);
    expect(definition.firstUse).toBe(false);
  }
});

it("translates a named class declaration and reconstructs an independently supplied triple", async () => {
  const factory = new OWLDataFactory();
  const declaration = factory.getOWLDeclarationAxiom(
    factory.getOWLClass(IRI.create("urn:Class")),
  );
  const ontology = new OWLOntology({
    axioms: [declaration],
    ontologyID: factory.getOWLOntologyID(IRI.create("urn:Ontology")),
  });
  const emit = forward({ makeFixtures: () => ({ declarations: ontology }) });
  const observe = jest.fn();
  expect(emit.workloads[0].operation(observe)).toBe(2);
  expect(observe).toHaveBeenCalledTimes(1);

  const dataset = rdfDatasetFactory.dataset([
    rdfDataFactory.quad(
      rdfDataFactory.namedNode("urn:Class"),
      rdfDataFactory.namedNode(
        "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      ),
      rdfDataFactory.namedNode("http://www.w3.org/2002/07/owl#Class"),
    ),
  ]);
  let reconstructed;
  class Translator extends RdfToOwlTranslator {
    async translate(data) {
      const result = await super.translate(data);
      reconstructed = result.ontology;
      return result;
    }
  }
  const load = reverse({
    makeFixtures: () => ({ ...fixtures, declarations: dataset }),
    Translator,
  });
  await expect(load.workloads[0].operation()).resolves.toBeUndefined();
  expect(reconstructed.getAxiomCount()).toBe(1);
  expect(reconstructed.containsAxiom(declaration)).toBe(true);
});

function instrument(trace) {
  jest.spyOn(performance, "now").mockImplementation(() => trace.push("now"));
  jest.spyOn(process, "memoryUsage").mockImplementation(() => {
    trace.push("heap");
    return { heapUsed: 42 };
  });
  jest.spyOn(globalThis, "setInterval").mockImplementation((_, ms) => {
    trace.push("interval", ms);
    return 17;
  });
  jest.spyOn(globalThis, "clearInterval").mockImplementation((id) => {
    trace.push("clear", id);
  });
  return {
    makeFixtures() {
      trace.push("setup");
      return fixtures;
    },
    check() {
      trace.push("check");
    },
  };
}

it("completes translation before clearing the RDF input sampler", async () => {
  const trace = [];
  const { check, makeFixtures } = instrument(trace);
  class Translator {
    async translate(dataset) {
      await Promise.resolve();
      trace.push(dataset.size);
    }
  }
  const run = await runParserProgram(
    () => setupRdfToOwl({ makeFixtures, Translator }),
    { check },
  );
  expect(trace).toEqual([
    "check",
    "setup",
    ...[5, 8, 3].flatMap((size) =>
      Array(6)
        .fill(["heap", "interval", 5, "now", size, "clear", 17, "now", "heap"])
        .flat(),
    ),
  ]);
  expect(run.observations.map(({ consumed }) => consumed)).toEqual(
    [5, 8, 3].flatMap((count) => Array(6).fill({ unit: "input-quads", count })),
  );
  const report = summarizeParserProgram(run, 5);
  expect(run.firstUse).toBeUndefined();
  expect(SAMPLE_INTERVAL_MS).toBe(5);
  expect(run.protocol).toMatchObject({
    fixtureGenerator: "owlapi-rdf-to-owl-benchmark-v1",
    datasetConstructionIncluded: false,
  });
  expect(report.results).toMatchObject([
    {
      id: "generated-rdf-declarations-large",
      shape: { axioms: 50000, quads: 5 },
    },
    { id: "generated-rdf-list-long", shape: { listItems: 25000, quads: 8 } },
    {
      id: "generated-rdf-expression-depth",
      shape: { expressionDepth: 256, quads: 3 },
    },
  ]);
});

it("observes before additions 1 and 257 synchronously, then reads final heap after wall time", async () => {
  const quad = rdfDataFactory.quad(
    rdfDataFactory.namedNode("urn:s"),
    rdfDataFactory.namedNode("urn:p"),
    rdfDataFactory.namedNode("urn:o"),
  );
  const trace = [];
  const { check, makeFixtures } = instrument(trace);
  class Translator {
    constructor({ datasetFactory }) {
      this.factory = datasetFactory;
    }
    translate(ontology) {
      const dataset = this.factory.dataset();
      trace.push(ontology.size);
      dataset.add(quad);
      trace.push("one");
      for (let i = 1; i < 256; i += 1) dataset.add(quad);
      trace.push("256");
      dataset.add(quad);
      trace.push("257");
      return dataset;
    }
  }
  const run = await runParserProgram(
    () => setupOwlToRdf({ makeFixtures, Translator }),
    { check },
  );
  expect(trace).toEqual([
    "check",
    "setup",
    ...[5, 8, 3].flatMap((size) =>
      Array(6)
        .fill([
          "heap",
          "now",
          size,
          "heap",
          "one",
          "256",
          "heap",
          "257",
          "now",
          "heap",
        ])
        .flat(),
    ),
  ]);
  // Repeated adds are sampled even though the dataset stores just one quad.
  expect(run.observations.map(({ consumed }) => consumed)).toEqual(
    Array(18).fill({ unit: "quads", count: 1 }),
  );
  const report = summarizeParserProgram(run, 5);
  expect(run.firstUse).toBeUndefined();
  expect(run.protocol).toMatchObject({
    fixtureGenerator: "owlapi-owl-to-rdf-benchmark-v1",
    heapSamplingIntervalQuads: 256,
    ontologyConstructionIncluded: false,
  });
  expect(run.protocol).not.toHaveProperty("heapSamplingIntervalMs");
  expect(report.results).toMatchObject([
    { id: "generated-owl-declarations-large", shape: { axioms: 50000 } },
    { id: "generated-owl-list-long", shape: { listItems: 25000 } },
    { id: "generated-owl-expression-depth", shape: { expressionDepth: 256 } },
  ]);
  for (const result of report.results) {
    expect(result.outputQuads).toBe(1);
    expect(result.measurements.map((m) => m.outputQuads)).toEqual(
      Array(5).fill(1),
    );
    expect(result.median).not.toHaveProperty("outputQuads");
  }
});

it("excludes warmups and stops at the first inconsistent measured dataset group", async () => {
  const { check, makeFixtures } = instrument([]);
  const sizes = [4, 1, 1, 1, 1, 1, 3, 2, 1, 2, 2, 2];
  const expected = [...sizes];
  const retained = [];
  class Translator {
    translate() {
      return { size: sizes.shift() };
    }
  }
  await expect(
    runParserProgram(() => setupOwlToRdf({ makeFixtures, Translator }), {
      check,
      observe: (row) => retained.push(row),
    }),
  ).rejects.toThrow(
    "generated-owl-list-long produced inconsistent dataset sizes",
  );
  expect(sizes).toEqual([]);
  expect(retained.map(({ measurement }) => measurement.outputQuads)).toEqual(
    expected,
  );
  expect(retained.slice(-5).map(({ phase, index }) => [phase, index])).toEqual(
    [0, 1, 2, 3, 4].map((index) => ["measured", index]),
  );
});

it("does not claim consumed input on interrupted translation", async () => {
  const trace = [];
  const { check, makeFixtures } = instrument(trace);
  const observe = jest.fn();
  const failure = new Error("interrupted");
  class Translator {
    async translate() {
      throw failure;
    }
  }
  await expect(
    runParserProgram(() => setupRdfToOwl({ makeFixtures, Translator }), {
      check,
      observe,
    }),
  ).rejects.toBe(failure);
  expect(observe).not.toHaveBeenCalled();
  expect(trace.slice(-2)).toEqual(["clear", 17]);
});
