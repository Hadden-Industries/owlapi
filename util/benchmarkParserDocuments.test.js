import generator from "./generate-owlapi-benchmark-fixtures.cjs";
import { jest } from "@jest/globals";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { setupDl } from "./benchmark-owlapi-dl.mjs";
import { setupFunctional } from "./benchmark-owlapi-functional.mjs";
import { setupKrss1 } from "./benchmark-owlapi-krss1.mjs";
import { setupKrss2 } from "./benchmark-owlapi-krss2.mjs";
import { setupManchester } from "./benchmark-owlapi-manchester.mjs";
import { setupOwlXml } from "./benchmark-owlapi-owlxml.mjs";
import { setupParserDocuments } from "./benchmarkParserDocuments.mjs";
import * as registries from "./benchmarkParserRegistries.mjs";
import {
  parserReport,
  runParserProgram,
  sampleHeap,
} from "./benchmarkSampling.mjs";

afterEach(() => jest.restoreAllMocks());

// Source order and public row aliases from the six programs at 7bc49d23.
// A phase number is also the expected registry identity at load time.
const large = { count: 50000 };
const deep = { depth: 256 };
const nested = ["functional-depth", { depth: 512 }];
const shared = ["functional", large];
const mismatch = ["mismatch", { bytes: 16777216 }];
const programs = [
  [
    setupFunctional,
    [shared, nested, mismatch],
    [
      ["functional-large", "functional"],
      ["functional-depth", "functional-depth"],
      ["mismatch-large", "mismatch"],
    ],
  ],
  [
    setupManchester,
    [["manchester", large], mismatch],
    [
      ["manchester-large", "manchester"],
      ["mismatch-large", "mismatch"],
    ],
  ],
  [
    setupOwlXml,
    [mismatch, ["owlxml", large]],
    [
      ["owlxml-large", "owlxml"],
      ["mismatch-large", "mismatch"],
    ],
  ],
  [
    setupDl,
    [["dl-depth", deep], ["dl", large], nested, shared, mismatch],
    [
      ["dl-large", "dl"],
      ["dl-depth", "dl-depth"],
      ["functional-large-phase9-control", "functional", 9],
      ["functional-large-phase10", "functional", 10],
      ["functional-depth-phase9-control", "functional-depth", 9],
      ["functional-depth-phase10", "functional-depth", 10],
      ["mismatch-large-phase9-control", "mismatch", 9],
      ["mismatch-large-phase10", "mismatch", 10],
    ],
  ],
  [
    setupKrss1,
    [shared, ["krss1-depth", deep], ["krss1", large], mismatch],
    [
      ["krss1-large", "krss1"],
      ["krss1-depth", "krss1-depth"],
      ["functional-large-phase16-control", "functional", 16],
      ["functional-large-phase17", "functional", 17],
      ["mismatch-large-phase16-control", "mismatch", 16],
      ["mismatch-large-phase17", "mismatch", 17],
    ],
  ],
  [
    setupKrss2,
    [nested, shared, ["krss2-depth", deep], ["krss2", large], mismatch],
    [
      ["krss2-large", "krss2"],
      ["krss2-depth", "krss2-depth"],
      ["functional-large-phase10-control", "functional", 10],
      ["functional-large-phase11", "functional", 11],
      ["functional-depth-phase10-control", "functional-depth", 10],
      ["functional-depth-phase11", "functional-depth", 11],
      ["mismatch-large-phase10-control", "mismatch", 10],
      ["mismatch-large-phase11", "mismatch", 11],
    ],
  ],
];
const reading = (i) => ({
  wallMs: i / 2,
  peakHeapBytes: 120 - i,
  peakHeapDeltaBytes: 60 - i,
  retainedHeapDeltaBytes: i - 12,
});

it.each(programs)(
  "preserves source, phases, units and report for %p",
  async (setup, inputs, rows) => {
    const events = [];
    let active = false;
    let index = 0;
    class Manager {
      constructor({ registry } = {}) {
        expect(active).toBe(true);
        this.registry = registry;
        events.push("manager");
      }
      loadOntologyFromOntologyDocument(...args) {
        expect(active).toBe(true);
        expect(args).toHaveLength(1);
        const [, type, phase] = rows[Math.floor(index / 6)];
        expect(this.registry?.descriptors).toBe(
          phase && registries[`phase${phase}Descriptors`],
        );
        const named = type === "krss1" || type === "krss1-depth";
        expect(args[0]).toEqual(
          named
            ? { text: type, options: { fileName: "benchmark.krss" } }
            : type,
        );
        events.push("load");
        if (type === "mismatch")
          throw Object.assign(new Error("expected"), {
            code: "UNPARSABLE_ONTOLOGY",
          });
        return {
          getAxioms: () => {
            throw new Error("extra traversal");
          },
        };
      }
    }
    const dependencies = {
      fixtures: {
        GENERATOR_VERSION: "fake",
        generateBenchmarkFixture(type, options) {
          expect(active).toBe(false);
          events.push([type, options]);
          return type;
        },
      },
      managers: { createOWLOntologyManager: () => new Manager() },
      Manager,
      Registry: class {
        constructor(descriptors) {
          expect(active).toBe(true);
          events.push("registry");
          this.descriptors = descriptors;
        }
      },
      Source: class {
        constructor(text, options) {
          expect(active).toBe(true);
          events.push("source");
          this.text = text;
          this.options = options;
        }
      },
    };
    const sample = async (operation, consume) => {
      active = true;
      const value = await operation();
      active = false;
      consume(value);
      return reading(index++);
    };
    const run = await runParserProgram(() => setup(dependencies), {
      check: async () => events.push("quiet"),
      samplers: new Map([["heap", sample]]),
    });
    const expected = ["quiet", ...inputs];
    const observations = [];
    const results = [];
    const hashes = {};
    for (const [alias, type, phase] of rows) {
      const id = "generated-" + alias;
      hashes[id] = createHash("sha256").update(type).digest("hex");
      const start = observations.length;
      for (let i = 0; i < 6; i++) {
        if (phase) expected.push("registry");
        if (type === "krss1" || type === "krss1-depth") expected.push("source");
        expected.push("manager", "load");
        observations.push({
          id,
          phase: i ? "measured" : "warmup",
          index: i ? i - 1 : 0,
          measurement: reading(start + i),
          consumed: {
            unit: type === "mismatch" ? "refusals" : "documents",
            count: 1,
          },
        });
      }
      results.push({
        id,
        median: reading(start + 3),
        measurements: [1, 2, 3, 4, 5].map((i) => reading(start + i)),
      });
    }
    expect(events).toEqual(expected);
    expect(run.inputSha256).toEqual(hashes);
    expect(run.observations).toEqual(observations);
    expect(JSON.parse(JSON.stringify(parserReport(run)))).toStrictEqual({
      schemaVersion: 1,
      environment: expect.any(Object),
      measuredOn: expect.any(String),
      protocol: {
        aggregation: "median",
        generator: "fake",
        warmups: 1,
        measuredRuns: 5,
        heapSamplingIntervalMs: 5,
        garbageCollectionRequestedBeforeEachRun:
          typeof globalThis.gc === "function",
      },
      results,
    });
  },
);

const fixtures = {
  GENERATOR_VERSION: "fake",
  generateBenchmarkFixture: (type) => type,
};
it.each([
  [undefined, "accepted the mismatched fixture"],
  [new Error("interrupted"), "interrupted"],
])(
  "does not record an invalid mismatch outcome (%p)",
  async (failure, message) => {
    const observe = jest.fn();
    const setup = () =>
      setupFunctional({
        fixtures,
        managers: {
          createOWLOntologyManager: () => ({
            loadOntologyFromOntologyDocument(text) {
              if (text === "mismatch" && failure) throw failure;
            },
          }),
        },
      });
    const sample = async (operation, consume) => {
      consume(await operation());
      return reading(0);
    };
    await expect(
      runParserProgram(setup, {
        check: async () => {},
        samplers: new Map([["heap", sample]]),
        observe,
      }),
    ).rejects.toThrow(message);
    expect(observe).toHaveBeenCalledTimes(12);
  },
);

it("refuses empty inputs and invalid control identities during setup", () => {
  expect(() =>
    setupManchester({
      fixtures: { ...fixtures, generateBenchmarkFixture: () => "" },
    }),
  ).toThrow("Missing generated parser document");
  expect(() =>
    setupParserDocuments(
      ({ controls, mismatch }) => controls(registries, 9, 11, mismatch()),
      { fixtures },
    ),
  ).toThrow("Invalid parser registry controls");
});

it("consumes heap results after stopping the clock and reading retained heap", async () => {
  const events = [];
  jest.spyOn(performance, "now").mockImplementation(() => events.push("wall"));
  jest.spyOn(process, "memoryUsage").mockImplementation(() => ({
    heapUsed: events.push("heap"),
  }));
  jest.spyOn(globalThis, "setInterval").mockReturnValue(42);
  jest
    .spyOn(globalThis, "clearInterval")
    .mockImplementation(() => events.push("stop"));
  const value = await sampleHeap(
    async () => events.push("load"),
    (count) => events.push(count),
  );
  expect(events).toEqual(["heap", "wall", "load", "stop", "wall", "heap", 3]);
  expect(value).toEqual({
    wallMs: 3,
    peakHeapBytes: 6,
    peakHeapDeltaBytes: 5,
    retainedHeapDeltaBytes: 5,
  });
});

it.each(programs)(
  "runs %p against real small checkout documents without timing",
  async (setup) => {
    const fixtures = {
      GENERATOR_VERSION: generator.GENERATOR_VERSION,
      generateBenchmarkFixture(type) {
        return generator.generateBenchmarkFixture(type, {
          count: 3,
          depth: 3,
          bytes: 256,
        });
      },
    };
    const { workloads } = setup({ fixtures });
    for (const { operation } of workloads)
      await expect(operation()).resolves.toBe(1);
  },
);

it.each([
  "functional",
  "owlxml",
  "dl",
  "krss1",
  "krss2",
  "manchester",
  "rdfxml",
])("publishes the native %s setup for worker dispatch", async (format) => {
  const { setupParserProgram, ...native } = await import(
    `./benchmark-owlapi-${format}.mjs`
  );
  expect(setupParserProgram).toEqual(expect.any(Function));
  expect(Object.values(native)).toContain(setupParserProgram);
});
