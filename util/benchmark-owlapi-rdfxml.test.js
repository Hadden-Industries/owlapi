import { jest } from "@jest/globals";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { setupRdfXml } from "./benchmark-owlapi-rdfxml.mjs";
import {
  parserReport,
  runParserProgram,
  sampleHeapWallLast,
} from "./benchmarkSampling.mjs";

afterEach(() => jest.restoreAllMocks());

it("stops the sampler before the wall and final heap reads and observes last", async () => {
  const events = [];
  let tick;
  const heaps = [100, 180, 90];
  jest.spyOn(process, "memoryUsage").mockImplementation(() => {
    events.push("heap");
    return { heapUsed: heaps.shift() };
  });
  jest.spyOn(globalThis, "setInterval").mockImplementation((callback, ms) => {
    tick = callback;
    events.push(ms);
    return 42;
  });
  jest
    .spyOn(globalThis, "clearInterval")
    .mockImplementation((id) => events.push(id));
  let now = 0;
  jest.spyOn(performance, "now").mockImplementation(() => {
    events.push("wall");
    now += 7;
    return now;
  });
  const measurement = await sampleHeapWallLast(
    async () => {
      events.push("operation");
      tick();
      return 3;
    },
    (count) => events.push(count),
  );
  expect(events).toEqual([
    "heap",
    5,
    "wall",
    "operation",
    "heap",
    42,
    "wall",
    "heap",
    3,
  ]);
  expect(measurement).toEqual({
    peakHeapBytes: 180,
    peakHeapDeltaBytes: 80,
    retainedHeapDeltaBytes: -10,
    wallMs: 7,
  });
});

// Synthetic trace from the pre-migration program at 0f16dbe9. Neither the
// fixture generator nor an actual timed parser operation runs here.
const reading = (i) => ({
  peakHeapBytes: 100 + i,
  peakHeapDeltaBytes: 40 - i,
  retainedHeapDeltaBytes: i - 6,
  wallMs: i / 2,
});

function example({ axioms = 17, quads = 29, interrupt } = {}) {
  const events = [];
  let active = false;
  const sources = [];
  const setup = jest.fn(() =>
    setupRdfXml({
      fixtures: {
        GENERATOR_VERSION: "synthetic",
        generateBenchmarkFixture(type, { count }) {
          events.push([type, count]);
          return count === 100 ? "abc" : "large!";
        },
      },
      Source: class {
        constructor(text, options) {
          expect(active).toBe(false);
          this.text = text;
          this.options = options;
          sources.push(this);
        }
      },
      Adapter: class {
        constructor() {
          expect(active).toBe(true);
          events.push("adapter");
        }
        parse(source) {
          expect(source).toBe(sources[1]);
          return {
            get size() {
              expect(active).toBe(true);
              events.push("quads");
              return quads;
            },
          };
        }
      },
      managers: {
        createOWLOntologyManager() {
          expect(active).toBe(true);
          events.push("manager");
          return {
            loadOntologyFromOntologyDocument(...args) {
              expect(args).toHaveLength(1);
              events.push(sources.indexOf(args[0]));
              return {
                getAxioms() {
                  expect(active).toBe(true);
                  events.push("axioms");
                  return { size: axioms };
                },
              };
            },
          };
        },
      },
    }),
  );
  let index = 0;
  const sample = jest.fn(async (operation, consume) => {
    active = true;
    const value = await operation();
    active = false;
    if (interrupt === index) throw new Error("interrupted");
    consume(value);
    return reading(index++);
  });
  const options = {
    check: async () => {
      events.push("quiet");
    },
    samplers: new Map([["heap-wall-last", sample]]),
  };
  return { setup, options, events, sources, sample };
}

it("retains cold load, syntax and public loads in native order and units", async () => {
  const { setup, options, events, sources } = example();
  const run = await runParserProgram(setup, options);
  expect(events).toEqual([
    "quiet",
    ["rdfxml", 100],
    ["rdfxml", 50000],
    "manager",
    0,
    "axioms",
    ...Array(6).fill(["adapter", "quads"]).flat(),
    ...Array(6).fill(["manager", 1, "axioms"]).flat(),
  ]);
  expect(sources).toEqual([
    {
      text: "abc",
      options: {
        documentIRI: "urn:owlapi-js:benchmark:rdfxml:first-use",
        fileName: "first-use.rdf",
      },
    },
    {
      text: "large!",
      options: {
        documentIRI: "urn:owlapi-js:benchmark:rdfxml:large",
        fileName: "generated-rdfxml-large.rdf",
      },
    },
  ]);
  const syntax = "generated-rdfxml-large.syntax-to-rdf";
  const load = "generated-rdfxml-large.end-to-end";
  const phases = ["warmup", ...Array(5).fill("measured")];
  const indices = [0, 0, 1, 2, 3, 4];
  expect(run.sampling).toBe("heap-wall-last");
  expect(run.inputSha256).toEqual({
    firstUse:
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    fixture: "9482ae7d4d40fb4ad75d03745fb200bb5c0fad9525baa199d3d7c99d1670dae5",
  });
  expect(run.observations).toEqual(
    ["first-use", ...phases, ...phases].map((phase, i) => ({
      id: i === 0 ? "generated-rdfxml-first-use" : i < 7 ? syntax : load,
      phase,
      index: [0, ...indices, ...indices][i],
      measurement: reading(i),
      consumed:
        i >= 1 && i <= 6
          ? { unit: "quads", count: 29 }
          : { unit: "axioms", count: 17 },
    })),
  );
  expect(parserReport(run)).toEqual({
    environment: {
      architecture: process.arch,
      cpu: expect.any(String),
      logicalCpuCount: expect.any(Number),
      node: process.version,
      nodeArguments: process.execArgv,
      os: expect.any(String),
      packageLockSha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
      totalMemoryBytes: expect.any(Number),
    },
    firstUse: {
      inputBytes: 3,
      measurement: reading(0),
      path: "manager -> first conditional RDF/XML dependency load -> shared RDF-to-OWL",
    },
    measuredOn: expect.any(String),
    protocol: {
      aggregation: "median",
      fixture: {
        bytes: 6,
        count: 50000,
        generator: "synthetic",
        id: "generated-rdfxml-large",
      },
      garbageCollectionRequestedBeforeEachRun:
        typeof globalThis.gc === "function",
      heapSamplingIntervalMs: 5,
      measuredRuns: 5,
      warmups: 1,
    },
    results: [
      {
        id: syntax,
        measurements: [2, 3, 4, 5, 6].map(reading),
        median: reading(4),
      },
      {
        id: load,
        measurements: [8, 9, 10, 11, 12].map(reading),
        median: reading(10),
      },
    ],
    schemaVersion: 1,
  });
});

it("consumes native RDF/XML quads and axioms against a hand-counted document", async () => {
  // Ontology header + two class declarations + subclass edge give four
  // triples. The header does not contribute an OWL axiom.
  const document = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
      xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#"
      xmlns:owl="http://www.w3.org/2002/07/owl#">
    <owl:Ontology rdf:about="urn:test:ontology"/>
    <owl:Class rdf:about="urn:test:A">
      <rdfs:subClassOf rdf:resource="urn:test:B"/>
    </owl:Class>
    <owl:Class rdf:about="urn:test:B"/>
  </rdf:RDF>`;
  const { options } = example();
  const run = await runParserProgram(
    () =>
      setupRdfXml({
        fixtures: {
          GENERATOR_VERSION: "hand-counted",
          generateBenchmarkFixture: () => document,
        },
      }),
    options,
  );
  const axioms = { unit: "axioms", count: 3 };
  expect(run.observations.map(({ consumed }) => consumed)).toEqual([
    axioms,
    ...Array(6).fill({ unit: "quads", count: 4 }),
    ...Array(6).fill(axioms),
  ]);
});

it("refuses contention before setup", async () => {
  const { setup, options, sample } = example();
  options.check = async () => {
    throw new Error("busy");
  };
  await expect(runParserProgram(setup, options)).rejects.toThrow("busy");
  expect(setup).not.toHaveBeenCalled();
  expect(sample).not.toHaveBeenCalled();
});

it.each([
  [{ axioms: 0 }, "no axioms", 1],
  [{ quads: 0 }, "no quads", 2],
  [{ quads: -2 }, "no quads", 2],
  [{ axioms: 1.5 }, "no axioms", 1],
  [{ interrupt: 9 }, "interrupted", 10],
])("stops without a report on %j", async (params, error, calls) => {
  const { setup, options, sample } = example(params);
  const prefix = [];
  options.observe = (entry) => prefix.push(entry);
  await expect(runParserProgram(setup, options)).rejects.toThrow(error);
  expect(sample).toHaveBeenCalledTimes(calls);
  expect(prefix.map(({ measurement }) => measurement)).toEqual(
    Array.from({ length: calls - 1 }, (_, i) => reading(i)),
  );
});
