import { jest } from "@jest/globals";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import {
  parserContract,
  parserDefinition,
  parserInputPins,
  parserProgramCase,
  parserPrograms,
} from "./performance/parser-contract.mjs";

const pins = {
  supportSha256: "a".repeat(64),
  workerSha256: "b".repeat(64),
  warmups: 1,
  measuredRuns: 5,
};

it("preserves every predecessor row and the original unflagged identity", () => {
  const inventory = JSON.parse(
    readFileSync(
      new URL(
        "../docs/compatibility/comparison-runner-migration.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const rows = inventory.suites["format-performance"].keys;
  expect(rows).toHaveLength(73);
  expect(
    parserPrograms.flatMap((name) =>
      parserContract(name).resultIds.map((id) => [name, id]),
    ),
  ).toEqual(rows);
  expect(parserDefinition("rdfxml", [], pins)).toEqual({
    schemaVersion: 1,
    scenario: "format-performance",
    scenarioVersion: 1,
    observationPoint: "format-program-sampling-run",
    engine: "javascript",
    input: "rdfxml",
    resultIds: [
      "generated-rdfxml-large.syntax-to-rdf",
      "generated-rdfxml-large.end-to-end",
    ],
    firstUse: true,
    ...pins,
  });
});

// Synthetic predecessor trace at 0f16dbe965abc9e55803b8f1cf15387dc275e63f.
// Counts include warmups and first use. No parser or clock is invoked.
it.each([
  ["functional", "sampleHeap", 18],
  ["manchester", "sampleHeap", 12],
  ["owlxml", "sampleHeap", 12],
  ["rdfxml", "sampleHeapWallLast", 13],
  ["turtle", "sampleEventLoop", 25],
  ["ntriples", "sampleEventLoop", 49],
  ["nquads", "sampleEventLoop", 49],
  ["trig", "sampleEventLoop", 49],
  ["jsonld", "sampleJsonLdEventLoop", 49],
  ["dl", "sampleHeap", 48],
  ["krss2", "sampleHeap", 48],
  ["krss1", "sampleHeap", 36],
  ["rdf-to-owl", "sampleHeap", 18],
  ["owl-to-rdf", "sampleObservedHeap", 18],
])("binds %s to its original sampler and cohort", (input, sampler, total) => {
  const spec = parserContract(input);
  expect(spec.workerPath).toBe("util/benchmark-owlapi-" + input + ".mjs");
  expect(spec.sampler).toBe(sampler);
  expect(spec.phases.length * 6 + Number(Boolean(spec.firstUse))).toBe(total);
  if (total % 6) {
    expect(spec.firstUse).toMatchObject({
      id: "generated-" + input + "-first-use",
      inputKey: "firstUse",
      unit: "axioms",
      expectedConsumption: 100,
    });
  }
  expect(Object.isFrozen(spec.phases[0])).toBe(true);
});

it("distinguishes native chunks, controls, refusals and generated fixture shapes", () => {
  const rdf = parserContract("nquads");
  expect(rdf.phases.slice(0, 4).map((row) => row.chunkSize)).toEqual([
    16384, 65536, 262144, 65536,
  ]);
  expect(rdf.phases.slice(4).map((row) => [row.registry, row.unit])).toEqual([
    [12, "axioms"],
    [13, "axioms"],
    [12, "refusals"],
    [13, "refusals"],
  ]);
  const dl = parserContract("dl");
  expect(dl.inputs[4]).toEqual({
    key: "generated-functional-depth-phase9-control",
    kind: "functional-depth",
    depth: 512,
    bytes: 12870,
  });
  const forward = parserProgramCase(parserDefinition("owl-to-rdf", [], pins));
  expect(forward.intervalQuads).toBe(256);
  expect(forward).not.toHaveProperty("intervalMs");
  expect(forward.shapes).toEqual([
    { axioms: 50000 },
    { listItems: 25000 },
    { expressionDepth: 256 },
  ]);
  expect(
    parserContract("rdf-to-owl").phases.map((p) => p.expectedConsumption),
  ).toEqual([50000, 50002, 257]);
});

it("extends JSON-LD only for the explicit historical quad budget", () => {
  // 01ed0fff5e9d190aa9031438a90ef3f23337edb8:docs/performance/jsonld-quad-budget/after.json
  const baseline = parserContract("jsonld");
  const flags = ["--quad-budget"];
  const spec = parserContract("jsonld", flags);
  const definition = parserDefinition("jsonld", flags, pins);
  expect(baseline.proofs).toEqual([]);
  expect(baseline.resultIds).toHaveLength(8);
  expect(definition.flags).toEqual(flags);
  expect(definition.resultIds).toEqual([
    ...baseline.resultIds,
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
  ]);
  expect(spec.proofs.map(({ profile }) => profile)).toEqual([
    { behaviorProfileId: "normative-v1", maxQuads: 50000 },
    { behaviorProfileId: "java-owlapi-5.5.1", maxQuads: 50000 },
    { behaviorProfileId: "java-owlapi-5.5.1", maxQuads: "unlimited" },
  ]);
  expect(spec.proofs).toEqual(
    spec.proofs.map(({ profile }) => ({
      inputKey: "fixture",
      profile,
      expectedConsumption: 50000,
    })),
  );
  expect(spec.phases.slice(8).map(({ unit }) => unit)).toEqual([
    "quads",
    "axioms",
    "quads",
    "refusals",
    "quads",
    "axioms",
    "quads",
    "refusals",
    "quads",
    "axioms",
    "quads",
  ]);
  expect(spec.phases[10].expectedConsumption).toBe(513);
  expect(spec.phases[11].profile.maxQuads).toBe(4);
  expect(spec.preparedInputKeys).toEqual(["list", "small"]);
  const hashes = { ...parserInputPins("jsonld", flags) };
  const row = parserProgramCase(definition, hashes);
  expect(row.inputs.slice(0, 2).map(({ bytes }) => bytes)).toEqual([
    9491, 4888891,
  ]);
  definition.resultIds.pop();
  expect(row.definition.resultIds).toHaveLength(19);
  expect(() => parserProgramCase(definition, hashes)).toThrow("definition");
  expect(() =>
    parserProgramCase(row.definition, { ...hashes, small: hashes.fixture }),
  ).toThrow("digest");
  delete hashes.small;
  expect(() => parserProgramCase(row.definition, hashes)).toThrow("inventory");
});

it("rejects unknown programs, flags and invalid pins", () => {
  expect(() => parserContract("../rdfxml")).toThrow("Unknown");
  expect(() => parserContract("rdfxml", ["--quad-budget"])).toThrow("flags");
  expect(() => parserContract("jsonld", ["--quad-budget=false"])).toThrow(
    "flags",
  );
  expect(() =>
    parserContract("jsonld", ["--quad-budget", "--quad-budget"]),
  ).toThrow("flags");
  const definition = parserDefinition("rdfxml", [], pins);
  expect(() =>
    parserProgramCase(definition, {
      ...parserInputPins("rdfxml"),
      fixture: "not a digest",
    }),
  ).toThrow("digest");
});

// Reconstruct the inline literals from util/benchmark-owlapi-jsonld.mjs at
// 1e5f3815179f04817d928fffabb65d4ec36b6d68 without importing a parser.
function historicalJsonLd({ kind, count, bytes, listItems }) {
  const sequence = (length, item) =>
    Array.from({ length }, (_, index) => item(index)).join(",");
  if (kind === "mismatch") return "x".repeat(bytes);
  if (kind === "functional") {
    const iri = "urn:owlapi-js:benchmark:functional";
    const declarations = Array.from(
      { length: count },
      (_, i) => `Declaration(Class(<${iri}#Class${i}>))`,
    );
    return `Ontology(<${iri}>\n${declarations.join("\n")}\n)`;
  }
  if (kind === "jsonld-list") {
    const items = sequence(listItems, (i) => `"item-${i}"`);
    return `{"@id":"urn:list:owner","urn:list:items":{"@list":[${items}]}}`;
  }
  if (kind !== "jsonld") throw Error("Unexpected JSON-LD fixture");
  const classes = sequence(
    count,
    (i) =>
      `{"@id":"urn:owlapi-js:benchmark:jsonld#Class${i}","@type":"http://www.w3.org/2002/07/owl#Class"}`,
  );
  return `[${classes}]`;
}

it("reproduces every pinned UTF-8 input without running workloads", () => {
  const corpus = createRequire(import.meta.url)(
    "./generate-owlapi-benchmark-fixtures.cjs",
  );
  const regenerated = new Map();
  for (const input of parserPrograms) {
    const flags = input === "jsonld" ? ["--quad-budget"] : [];
    const contract = parserContract(input, flags);
    const hashes = parserInputPins(input, flags);
    expect(Object.isFrozen(hashes)).toBe(true);
    expect(Object.keys(hashes)).toEqual(contract.inputKeys);
    if (contract.shape === "translation") {
      expect(hashes).toEqual({});
      continue;
    }
    if (input !== "jsonld")
      expect(contract.generator).toBe(corpus.GENERATOR_VERSION);
    for (const { key, ...spec } of contract.inputs) {
      const recipe = [
        contract.generator,
        spec.kind,
        spec.count,
        spec.depth,
        spec.listItems,
        spec.bytes,
      ].join("/");
      if (!regenerated.has(recipe)) {
        const text =
          input === "jsonld"
            ? historicalJsonLd(spec)
            : corpus.generateBenchmarkFixture(spec.kind, spec);
        expect(Buffer.byteLength(text)).toBe(spec.bytes);
        regenerated.set(
          recipe,
          createHash("sha256").update(text).digest("hex"),
        );
      }
      expect(hashes[key]).toBe(regenerated.get(recipe));
    }
    const row = parserProgramCase(parserDefinition(input, flags, pins), hashes);
    expect(row.inputs).toEqual(
      contract.inputs.map((spec) => ({
        ...spec,
        sha256: hashes[spec.key],
      })),
    );
  }
  // Both generators emit the same 16 MiB mismatch document.
  expect(regenerated.size).toBe(29);
  expect(new Set(regenerated.values()).size).toBe(28);
});

it("selects only the requested parser input pins", () => {
  const { list, small, ...baseline } = parserInputPins("jsonld", [
    "--quad-budget",
  ]);
  expect(list).toMatch(/^[a-f0-9]{64}$/u);
  expect(small).toMatch(/^[a-f0-9]{64}$/u);
  expect(parserInputPins("jsonld")).toEqual(baseline);
  expect(() => parserInputPins("unknown")).toThrow("Unknown");
  expect(() => parserInputPins("jsonld", ["--other"])).toThrow("flags");
  expect(() => parserInputPins("trig", ["--quad-budget"])).toThrow("flags");
});

// Compare the native setup descriptions without starting a sampler or calling
// an operation. Tiny tokens stand in for generated sources and typed fixtures.
// JSON-LD constructs its bounded inline strings before optional graph proofs.
it.each(parserPrograms)("agrees with the native %s setup", async (input) => {
  const spec = parserContract(input);
  const { setupParserProgram } = await import("../" + spec.workerPath);
  const token = (kind, { count, depth, bytes }) =>
    [kind, count ?? depth ?? bytes].join("/");
  const setup = setupParserProgram({
    argv: [],
    Source: class {},
    fixtures: {
      GENERATOR_VERSION: spec.generator,
      generateBenchmarkFixture: token,
    },
    makeFixtures: () => ({
      declarations: { size: 50000 },
      list: { size: 50002 },
      depth: { size: 257 },
    }),
  });
  const operation = ({ id, unit, shape, chunkSize, inputBytes }) => ({
    id,
    unit,
    shape,
    chunkSize,
    inputBytes,
  });
  expect(setup.sampling).toBe(spec.sampling);
  expect(setup.workloads.map(operation)).toEqual(spec.phases.map(operation));
  if (spec.firstUse) {
    expect(setup.firstUse).toMatchObject({
      id: spec.firstUse.id,
      unit: spec.firstUse.unit,
      path: spec.firstUse.path,
    });
  } else expect(setup.firstUse).toBeUndefined();
  if (spec.shape === "translation") {
    expect(setup.protocol.fixtureGenerator).toBe(spec.generator);
    expect(setup.protocol.heapSamplingIntervalQuads).toBe(spec.intervalQuads);
    expect(setup.inputSha256).toBeUndefined();
  } else if (spec.shape === "jsonld") {
    expect(setup.inputSha256).toEqual(parserInputPins(input));
    expect(setup.prepareWorkloads).toBeUndefined();
  } else {
    expect(setup.inputSha256).toEqual(
      Object.fromEntries(
        spec.inputs.map(({ key, kind, ...recipe }) => [
          key,
          createHash("sha256").update(token(kind, recipe)).digest("hex"),
        ]),
      ),
    );
  }
});

test("each direct parser entry delegates before checkout setup", async () => {
  const delegateParserProgram = jest.fn();
  const original = process.argv;
  jest.unstable_mockModule("./performance/cli.mjs", () => ({
    delegateParserProgram,
  }));
  try {
    await jest.isolateModulesAsync(async () => {
      for (const input of parserPrograms) {
        const path = "./benchmark-owlapi-" + input + ".mjs";
        process.argv = [
          original[0],
          fileURLToPath(new URL(path, import.meta.url)),
        ];
        await import(path);
      }
    });
    expect(delegateParserProgram.mock.calls).toEqual(
      parserPrograms.map((input) => [input]),
    );
  } finally {
    process.argv = original;
    jest.unstable_unmockModule("./performance/cli.mjs");
  }
});
