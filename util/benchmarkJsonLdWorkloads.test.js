import { summarizeParserProgram } from "./owlapi-reference/comparison-statistics.mjs";
import { jest } from "@jest/globals";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { bindParserSetup } from "./performance/parser-worker.mjs";
import {
  parserContract,
  parserInputPins,
} from "./performance/parser-contract.mjs";
import { setupJsonLd, setupParserProgram } from "./benchmark-owlapi-jsonld.mjs";
import {
  phase14Descriptors,
  phase15Descriptors,
} from "./benchmarkParserRegistries.mjs";
import {
  runParserProgram,
  sampleJsonLdEventLoop,
} from "./benchmarkSampling.mjs";

afterEach(() => jest.restoreAllMocks());

const nativeRows = [
  "generated-jsonld-large.syntax-to-rdf",
  "generated-jsonld-large.end-to-end",
  "generated-functional-large-phase14-control",
  "generated-functional-large-phase15",
  "generated-mismatch-large-phase14-control",
  "generated-mismatch-1m-phase15-scale",
  "generated-mismatch-4m-phase15-scale",
  "generated-mismatch-large-phase15",
];

// Synthetic operations only. The original program loads once before proofs,
// then takes one warmup and five samples per row in descriptor order.
function cohort(argv) {
  const calls = [];
  class Source {
    constructor(text, options) {
      this.bytes = text.length;
      this.iri = options?.documentIRI;
    }
  }
  class Registry {
    constructor(descriptors) {
      this.descriptors = descriptors;
    }
  }
  class Manager {
    constructor(options) {
      this.options = options;
    }
    loadOntologyFromOntologyDocument(source, config) {
      calls.push(["load", this.options, source, config]);
      if (source.iri?.includes(":mismatch:"))
        throw Object.assign(new Error(), { code: "UNPARSABLE_ONTOLOGY" });
      if (config?.maxQuads === 4)
        throw Object.assign(new Error(), {
          code: "RESOURCE_LIMIT_EXCEEDED",
          limit: 4,
        });
      return { getAxioms: () => ({ size: 7 }), getAxiomCount: () => 50_000 };
    }
  }
  class Adapter {
    parse(source, config) {
      calls.push(["parse", source, config]);
      return {
        dataset: {
          size: source.iri ? 50_000 : 513,
          *[Symbol.iterator]() {
            calls.push([
              "proof",
              config.getBehaviorProfileId(),
              config.maxQuads,
            ]);
            for (let i = 0; i < 50_000; i++)
              yield {
                subject: { value: "urn:owlapi-js:benchmark:jsonld#Class" + i },
                graph: { termType: "DefaultGraph" },
                predicate: {
                  value: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
                },
                object: { value: "http://www.w3.org/2002/07/owl#Class" },
              };
          },
        },
      };
    }
  }
  const options = { argv, Source, Adapter, Manager, Registry };
  const sample = async (operation, consume) => {
    consume(await operation());
    return {
      maxEventLoopDelayMs: 1,
      peakHeapBytes: 120,
      peakHeapDeltaBytes: 20,
      retainedHeapDeltaBytes: 10,
      wallMs: 10,
      operationMs: 8,
      postOperationMs: 2,
    };
  };
  const hooks = {
    check: () => calls.push(["check"]),
    samplers: new Map([["jsonld-event-loop", sample]]),
  };
  return { calls, options, hooks };
}

it.each([false, true])(
  "preserves the JSON-LD cohort (budget %p)",
  async (budget) => {
    const { calls, options, hooks } = cohort([
      budget ? "--quad-budget" : "--quad-budget=false",
    ]);
    expect(setupParserProgram).toBe(setupJsonLd);
    const setup = setupParserProgram(options);
    const { workloads, inputSha256 } = setup;
    expect(workloads).toHaveLength(8);
    expect(inputSha256).not.toHaveProperty("list");
    const flags = budget ? options.argv : [];
    const bound = bindParserSetup(
      setup,
      parserContract("jsonld", flags),
      parserInputPins("jsonld", flags),
      async (proof) => {
        await Promise.resolve();
        calls.push(["reported", proof]);
      },
    );
    const run = await runParserProgram(() => bound, hooks);
    expect(setup.workloads).toBe(workloads);
    expect(workloads).toHaveLength(budget ? 19 : 8);
    expect(run.inputSha256).toBe(inputSha256);
    // Independent byte reconstruction from 05da298c, including LF separators.
    expect(inputSha256).toEqual({
      firstUse:
        "4bd7e9d7fb75ff36d98ff0a5e204ce4a5f75f62f8f1faf480e93850ec7dcc0e0",
      fixture:
        "6bc048a0fb19fab1cd2e67873ea890e036212aa909cc11a80641ccc0a01ecf9e",
      functional:
        "bbfdaa4bd15eb7aca09759c4e6619d4494766b42b47d387c025df0a735808d5e",
      mismatch1048576:
        "8f990ba0b577b51cf009ea049368c16bbda1b21e1b93be07a824758bb253c39b",
      mismatch4194304:
        "baa7a6d36ffa957552df230235c2d51d735f28d49c58a5f3438a3a973a25a37d",
      mismatch16777216:
        "a06c26cbac8b80704f420222dae5658b88ff2da96702d12ef7a4223e9361f7c1",
      ...(budget && {
        list: "608b82efa1d7272f3b2aa54f08c49d10f9f43783320265720fa5fc1009ea6021",
        small:
          "6ae7a9149c123479f9f2e1e795c07e420a5d6e76374f5c3f5f2140d563d789f5",
      }),
    });
    if (budget) {
      expect(calls.slice(2, 12).map(([kind]) => kind)).toEqual([
        "parse",
        "proof",
        "reported",
        "parse",
        "proof",
        "reported",
        "parse",
        "proof",
        "reported",
        "parse",
      ]);
    }
    expect(
      calls.filter(([kind]) => kind === "reported").map(([, proof]) => proof),
    ).toEqual(
      budget
        ? [
            { behaviorProfileId: "normative-v1", maxQuads: 50000 },
            { behaviorProfileId: "java-owlapi-5.5.1", maxQuads: 50000 },
            { behaviorProfileId: "java-owlapi-5.5.1", maxQuads: "unlimited" },
          ].map((profile) => ({
            inputKey: "fixture",
            profile,
            expectedConsumption: 50000,
          }))
        : [],
    );
    expect(calls[0]).toEqual(["check"]);
    expect(calls[1][1].registry.descriptors).toBe(phase15Descriptors);
    expect(calls[1][2].iri).toBe("urn:owlapi-js:benchmark:jsonld:first-use");
    expect(calls.filter(([kind]) => kind === "proof")).toEqual(
      budget
        ? [
            ["proof", "normative-v1", 50_000],
            ["proof", "java-owlapi-5.5.1", 50_000],
            ["proof", "java-owlapi-5.5.1", Infinity],
          ]
        : [],
    );
    const loads = calls.filter(([kind]) => kind === "load");
    expect(loads[7][1].registry.descriptors).toBe(phase14Descriptors);
    expect(loads[13][1].registry.descriptors).toBe(phase15Descriptors);
    expect(loads[19][1].registry.descriptors).toBe(phase14Descriptors);
    expect(loads[25][1].registry.descriptors).toBe(phase15Descriptors);
    expect(run.observations).toHaveLength(budget ? 115 : 49);
    expect(run.observations[0]).toMatchObject({
      phase: "first-use",
      consumed: { unit: "axioms", count: 7 },
    });
    expect(run.observations[1].consumed).toEqual({
      unit: "quads",
      count: 50_000,
    });
    expect(run.observations[25].consumed).toEqual({
      unit: "refusals",
      count: 1,
    });
    const report = summarizeParserProgram(run, 5);
    const extra = [
      "normative-finite.syntax-to-rdf",
      "normative-finite.end-to-end",
      "normative-finite.rdf-list",
      "normative-finite.first-excess",
      "java-finite.syntax-to-rdf",
      "java-finite.end-to-end",
      "java-finite.rdf-list",
      "java-finite.first-excess",
      "java-unlimited.syntax-to-rdf",
      "java-unlimited.end-to-end",
      "java-unlimited.rdf-list",
    ];
    expect(report.results.map(({ id }) => id)).toEqual(
      budget ? [...nativeRows, ...extra] : nativeRows,
    );
    expect(report.results.every((row) => row.measurements.length === 5)).toBe(
      true,
    );
    expect(report.gates.boundedDetection).toMatchObject({
      baseline: {
        id: "phase14.accepted.generated-mismatch-large",
        peakHeapDeltaBytes: 42_816,
        wallMs: 13.34,
      },
      pass: true,
      scale: {
        samples: [1_048_576, 4_194_304, 16_777_216].map((inputBytes) => ({
          inputBytes,
          peakHeapDeltaBytes: 20,
          wallMs: 10,
        })),
      },
    });
    for (const row of run.observations)
      if (row.id === nativeRows[7]) row.measurement.wallMs = 100;
    expect(summarizeParserProgram(run, 5).gates.boundedDetection.pass).toBe(
      false,
    );
  },
);

it("refuses an incomplete graph before the first warmup", async () => {
  const { options, hooks } = cohort(["--quad-budget"]);
  options.Adapter = class {
    parse() {
      return { dataset: [] };
    }
  };
  const observe = jest.fn();
  await expect(
    runParserProgram(() => setupJsonLd(options), { ...hooks, observe }),
  ).rejects.toThrow("Incomplete class graph");
  expect(observe).toHaveBeenCalledTimes(1);
});

it("stops before the next proof or warmup when proof reporting fails", async () => {
  const { options, hooks, calls } = cohort(["--quad-budget"]);
  const interrupted = new Error("interrupted");
  const reportProof = jest.fn().mockRejectedValue(interrupted);
  await expect(
    runParserProgram(() => setupJsonLd(options), { ...hooks, reportProof }),
  ).rejects.toBe(interrupted);
  expect(calls.map(([kind]) => kind)).toEqual([
    "check",
    "load",
    "parse",
    "proof",
  ]);
});

it("propagates interruptions and refuses an unexpected mismatch success", async () => {
  const { options } = cohort([]);
  const interrupted = new Error("interrupted");
  const load = jest.spyOn(
    options.Manager.prototype,
    "loadOntologyFromOntologyDocument",
  );
  load.mockRejectedValueOnce(interrupted).mockResolvedValueOnce({});
  const mismatch = setupJsonLd(options).workloads[4];
  await expect(mismatch.operation()).rejects.toBe(interrupted);
  await expect(mismatch.operation()).rejects.toThrow("unexpectedly parsed");
});

it("consumes after the last heap observation and JSON-LD wall clock", async () => {
  const trace = [];
  jest.spyOn(process, "memoryUsage").mockImplementation(() => {
    trace.push("heap");
    return { heapUsed: 42 };
  });
  jest.spyOn(performance, "now").mockImplementation(() => trace.push("now"));
  jest.spyOn(globalThis, "setInterval").mockImplementation((_, ms) => {
    trace.push("interval", ms);
    return 17;
  });
  jest.spyOn(globalThis, "setTimeout").mockImplementation((turn, ms) => {
    trace.push("turn", ms);
    turn();
  });
  jest.spyOn(globalThis, "clearInterval").mockImplementation((id) => {
    trace.push("clear", id);
  });
  await sampleJsonLdEventLoop(
    () => {
      trace.push("operation");
      return 23;
    },
    (count) => trace.push("consume", count),
  );
  expect(trace).toEqual([
    "heap",
    "now",
    "interval",
    5,
    "now",
    "operation",
    "now",
    "turn",
    0,
    "clear",
    17,
    "heap",
    "now",
    "consume",
    23,
  ]);
});
