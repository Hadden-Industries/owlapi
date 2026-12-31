import { summarizeParserProgram } from "./owlapi-reference/comparison-statistics.mjs";
import generator from "./generate-owlapi-benchmark-fixtures.cjs";
import { createHash } from "node:crypto";
import { jest } from "@jest/globals";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { setupTurtle } from "./benchmark-owlapi-turtle.mjs";
import { setupNTriples } from "./benchmark-owlapi-ntriples.mjs";
import { setupNQuads } from "./benchmark-owlapi-nquads.mjs";
import { setupTriG } from "./benchmark-owlapi-trig.mjs";
import {
  phase11Descriptors,
  phase12Descriptors,
  phase13Descriptors,
  phase14Descriptors,
} from "./benchmarkParserRegistries.mjs";
import { runParserProgram, sampleEventLoop } from "./benchmarkSampling.mjs";

afterEach(() => jest.restoreAllMocks());

it("observes consumption after the final turn, wall clock and heap read", async () => {
  const events = [];
  let tick;
  const heaps = [100, 160, 90];
  const times = [1, 2, 5, 14, 17];
  jest.spyOn(process, "memoryUsage").mockImplementation(() => {
    events.push("heap");
    return { heapUsed: heaps.shift() };
  });
  jest.spyOn(performance, "now").mockImplementation(() => {
    events.push("clock");
    return times.shift();
  });
  jest.spyOn(globalThis, "setInterval").mockImplementation((callback, ms) => {
    tick = callback;
    events.push(ms);
    return 42;
  });
  jest.spyOn(globalThis, "setTimeout").mockImplementation((resolve, ms) => {
    events.push(ms);
    tick();
    resolve();
  });
  jest
    .spyOn(globalThis, "clearInterval")
    .mockImplementation((id) => events.push(id));
  const result = await sampleEventLoop(
    () => {
      events.push("parse");
      return 23;
    },
    (count) => events.push(count),
  );
  expect(events).toEqual([
    "heap",
    "clock",
    5,
    "clock",
    "parse",
    "clock",
    0,
    "clock",
    "heap",
    42,
    "clock",
    "heap",
    23,
  ]);
  expect(result).toEqual({
    maxEventLoopDelayMs: 8,
    operationMs: 3,
    postOperationMs: 12,
    wallMs: 15,
    peakHeapBytes: 160,
    peakHeapDeltaBytes: 60,
    retainedHeapDeltaBytes: -10,
  });
});

// Independent historical ordering and settings from 7bc49d23.
const phases = new Map([
  [phase11Descriptors, 11],
  [phase12Descriptors, 12],
  [phase13Descriptors, 13],
  [phase14Descriptors, 14],
]);
const reading = (i) => ({
  maxEventLoopDelayMs: 2 * i,
  operationMs: i,
  postOperationMs: 4,
  wallMs: i + 4,
  peakHeapBytes: 100 + i,
  peakHeapDeltaBytes: 30 + i,
  retainedHeapDeltaBytes: i - 5,
});

function example(
  setup,
  { mismatch = "UNPARSABLE_ONTOLOGY", quads = 7, axioms = 3 } = {},
) {
  const events = [];
  const sources = [];
  let active = false;
  let index = 0;
  const sample = async (operation, consume) => {
    active = true;
    const value = await operation();
    active = false;
    consume(value);
    return reading(index++);
  };
  class Manager {
    constructor({ registry } = {}) {
      expect(active).toBe(true);
      this.phase = registry?.phase;
      events.push(["manager", this.phase]);
    }
    loadOntologyFromOntologyDocument(...args) {
      expect(args).toHaveLength(1);
      const source = args[0];
      expect(sources).toContain(source);
      events.push(source.text);
      if (source.text === "mismatch" && mismatch)
        throw Object.assign(new Error("load interrupted"), { code: mismatch });
      return {
        getAxioms() {
          expect(active).toBe(true);
          events.push("axioms");
          return { size: axioms };
        },
      };
    }
  }
  const program = () =>
    setup({
      fixtures: {
        GENERATOR_VERSION: "probe",
        generateBenchmarkFixture(type, options) {
          expect(active).toBe(false);
          events.push([type, options]);
          return options.count === 100 ? "cold" : type;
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
      createAdapter({ chunkSize }) {
        expect(active).toBe(true);
        events.push(["adapter", chunkSize]);
        return {
          parse(source) {
            expect(source).toBe(sources.at(-1));
            return {
              dataset: {
                get size() {
                  expect(active).toBe(true);
                  events.push("quads");
                  return quads;
                },
              },
            };
          },
        };
      },
      managers: { createOWLOntologyManager: () => new Manager() },
      Manager,
      Registry: class {
        constructor(descriptors) {
          expect(active).toBe(true);
          this.phase = phases.get(descriptors);
          expect(this.phase).toBeDefined();
        }
      },
    });
  const options = {
    check: () => events.push("quiet"),
    samplers: new Map([["event-loop", sample]]),
  };
  return { events, sources, program, options };
}

it.each([
  ["turtle", "ttl", setupTurtle, undefined],
  ["ntriples", "nt", setupNTriples, 12],
  ["nquads", "nq", setupNQuads, 13],
  ["trig", "trig", setupTriG, 14],
])(
  "replays %s controls, source setup and native consumption",
  async (format, ext, setup, phase) => {
    const { events, sources, program, options } = example(setup);
    const run = await runParserProgram(program, options);
    const id = `generated-${format}-large`;
    const load = (text, number) => [["manager", number], text, "axioms"];
    const expected = [
      "quiet",
      ...(phase
        ? [
            ["functional", { count: 50000 }],
            ["mismatch", { bytes: 16777216 }],
          ]
        : []),
      [format, { count: 100 }],
      [format, { count: 50000 }],
      ...load("cold", phase),
    ];
    expect(sources).toEqual([
      {
        text: "cold",
        options: {
          documentIRI: `urn:owlapi-js:benchmark:${format}:first-use`,
          fileName: `first-use.${ext}`,
        },
      },
      ...(phase ? [{ text: "functional" }, { text: "mismatch" }] : []),
      {
        text: format,
        options: {
          documentIRI: `urn:owlapi-js:benchmark:${format}:large`,
          fileName: `${id}.${ext}`,
        },
      },
    ]);
    const cases = [
      ...[16384, 65536, 262144].map((size) => [
        `${id}.syntax-to-rdf.chunk-${size}`,
        [["adapter", size], "quads"],
        "quads",
        7,
        size,
      ]),
      [`${id}.end-to-end`, load(format, phase), "axioms", 3, 65536],
    ];
    if (phase) {
      cases.push(
        [
          `generated-functional-large-phase${phase - 1}-control`,
          load("functional", phase - 1),
          "axioms",
          3,
        ],
        [
          `generated-functional-large-phase${phase}`,
          load("functional", phase),
          "axioms",
          3,
        ],
        [
          `generated-mismatch-large-phase${phase - 1}-control`,
          [["manager", phase - 1], "mismatch"],
          "refusals",
          1,
        ],
        [
          `generated-mismatch-large-phase${phase}`,
          [["manager", phase], "mismatch"],
          "refusals",
          1,
        ],
      );
    }
    expect(run.observations[0]).toEqual({
      id: `generated-${format}-first-use`,
      phase: "first-use",
      index: 0,
      measurement: reading(0),
      consumed: { unit: "axioms", count: 3 },
    });
    const digest = (text) => createHash("sha256").update(text).digest("hex");
    expect(run.inputSha256).toEqual({
      firstUse: digest("cold"),
      fixture: digest(format),
      ...(phase
        ? { functional: digest("functional"), mismatch: digest("mismatch") }
        : {}),
    });
    const report = summarizeParserProgram(run, 5);
    expect(run.firstUse).toMatchObject({
      inputBytes: 4,
      measurement: reading(0),
    });
    expect(run.fixture).toEqual({
      id,
      bytes: format.length,
      generator: "probe",
      count: 50000,
    });
    expect(report.results).toHaveLength(cases.length);
    expect(run.observations).toHaveLength(1 + 6 * cases.length);
    cases.forEach(([name, calls, unit, count, chunkSize], row) => {
      const start = 1 + row * 6;
      const metadata = chunkSize ? { chunkSize } : {};
      for (let i = 0; i < 6; i++) {
        expected.push(...calls);
        expect(run.observations[start + i]).toEqual({
          ...metadata,
          id: name,
          phase: i ? "measured" : "warmup",
          index: i ? i - 1 : 0,
          measurement: reading(start + i),
          consumed: { unit, count },
        });
      }
      expect(report.results[row]).toStrictEqual({
        ...metadata,
        id: name,
        measurements: [1, 2, 3, 4, 5].map((i) => reading(start + i)),
        median: reading(start + 3),
      });
    });
    expect(events).toEqual(expected);
  },
);

it.each([
  [{ mismatch: null }, "unexpectedly parsed", 37],
  [{ mismatch: "ABORTED" }, "load interrupted", 37],
  [{ quads: 0 }, "no quads", 1],
  [{ axioms: 0 }, "no OWL axioms", 0],
])(
  "stops at the first failed operation for %j",
  async (params, error, length) => {
    const { program, options } = example(setupNTriples, params);
    const prefix = [];
    options.observe = (entry) => prefix.push(entry);
    await expect(runParserProgram(program, options)).rejects.toThrow(error);
    expect(prefix).toHaveLength(length);
    expect(prefix.map(({ measurement }) => measurement)).toEqual(
      Array.from({ length }, (_, i) => reading(i)),
    );
  },
);

it.each([
  ["turtle", setupTurtle],
  ["ntriples", setupNTriples],
  ["nquads", setupNQuads],
  ["trig", setupTriG],
])(
  "dispatches %s against small checkout documents without timing",
  async (format, setup) => {
    const { setupParserProgram } = await import(
      `./benchmark-owlapi-${format}.mjs`
    );
    expect(setupParserProgram).toBe(setup);
    const { firstUse, workloads } = setupParserProgram({
      fixtures: {
        GENERATOR_VERSION: generator.GENERATOR_VERSION,
        generateBenchmarkFixture(type, { count }) {
          return generator.generateBenchmarkFixture(type, {
            count: count === 100 ? 2 : 3,
            bytes: 256,
          });
        },
      },
    });
    await expect(firstUse.operation()).resolves.toBe(2);
    for (const { operation, unit } of workloads)
      await expect(operation()).resolves.toBe(unit === "refusals" ? 1 : 3);
  },
);
