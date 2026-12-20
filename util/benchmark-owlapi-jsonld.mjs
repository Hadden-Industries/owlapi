import {
  median,
  medianEventLoopTimes,
  RUN_COUNT,
  WARMUP_COUNT,
  SAMPLE_INTERVAL_MS,
  sampleJsonLdEventLoop as sample,
} from "./benchmarkSampling.mjs";
import {
  phase14Descriptors,
  phase15Descriptors,
} from "./benchmarkParserRegistries.mjs";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cpus, release, totalmem } from "node:os";

import process from "node:process";

import { StringDocumentSource } from "../io/index.js";
import { OWLDocumentFormats } from "../formats/index.js";
import { OWLOntologyLoaderConfiguration } from "../model/owlOntologyLoaderConfiguration.js";
import { OWLOntologyManager } from "../model/owlOntologyManager.js";
import { OWLParserRegistry } from "../internal/parsing/parserRegistry.js";

import { JsonLdSyntaxAdapter } from "../internal/parsing/jsonld/jsonLdSyntaxAdapter.js";

import {
  assertQuiescentMachine,
  evaluateBoundedDetectionGate,
} from "./benchmarkEnvironment.mjs";

await assertQuiescentMachine();

const MISMATCH_INPUT_BYTES = Object.freeze([1_048_576, 4_194_304, 16_777_216]);
// Pin the last accepted value rather than judging release fitness only against
// a favorable or unfavorable same-process control. The paired Phase 14 result
// remains in the report as diagnostic evidence; this is the governed baseline.
const ACCEPTED_PHASE14_MISMATCH = Object.freeze({
  peakHeapDeltaBytes: 42_816,
  wallMs: 13.34,
});
const classDocument = (count) =>
  JSON.stringify(
    Array.from({ length: count }, (_, index) => ({
      "@id": `urn:owlapi-js:benchmark:jsonld#Class${index}`,
      "@type": "http://www.w3.org/2002/07/owl#Class",
    })),
  );
const functionalLarge = `Ontology(<urn:owlapi-js:benchmark:functional>
${Array.from(
  { length: 50_000 },
  (_, index) =>
    `Declaration(Class(<urn:owlapi-js:benchmark:functional#Class${index}>))`,
).join("\n")}
)`;
const fixtures = Object.freeze({
  firstUse: classDocument(100),
  jsonLdLarge: classDocument(50_000),
});
// Construct mismatch sources outside every sample. The scaling measurement is
// about parser selection, not the deliberate cost of allocating the fixture.
const mismatchSources = Object.freeze(
  MISMATCH_INPUT_BYTES.map(
    (inputBytes) =>
      new StringDocumentSource("x".repeat(inputBytes), {
        documentIRI: `urn:owlapi-js:benchmark:mismatch:${inputBytes}`,
      }),
  ),
);
const sources = Object.freeze({
  firstUse: new StringDocumentSource(fixtures.firstUse, {
    contentType: "application/ld+json",
    documentIRI: "urn:owlapi-js:benchmark:jsonld:first-use",
  }),
  functional: new StringDocumentSource(functionalLarge),
  jsonLd: new StringDocumentSource(fixtures.jsonLdLarge, {
    contentType: "application/ld+json",
    documentIRI: "urn:owlapi-js:benchmark:jsonld:large",
  }),
});

const syntaxOnly = async () => {
  const { dataset } = await new JsonLdSyntaxAdapter().parse(sources.jsonLd);
  if (dataset.size !== 50_000) {
    throw new Error("The JSON-LD syntax benchmark produced the wrong size");
  }
};
const parseWithDescriptors = async (source, descriptors) => {
  const ontology = await new OWLOntologyManager({
    registry: new OWLParserRegistry(descriptors),
  }).loadOntologyFromOntologyDocument(source);
  if (ontology.getAxioms().size === 0) {
    throw new Error("The JSON-LD benchmark produced no OWL axioms");
  }
};
const rejectMismatch = async (source, descriptors) => {
  try {
    await new OWLOntologyManager({
      registry: new OWLParserRegistry(descriptors),
    }).loadOntologyFromOntologyDocument(source);
  } catch (error) {
    if (error?.code === "UNPARSABLE_ONTOLOGY") {
      return;
    }
    throw error;
  }
  throw new Error("The JSON-LD mismatch benchmark unexpectedly parsed");
};

const firstUse = await sample(() =>
  parseWithDescriptors(sources.firstUse, phase15Descriptors),
);
const benchmarks = [
  {
    id: "generated-jsonld-large.syntax-to-rdf",
    operation: syntaxOnly,
  },
  {
    id: "generated-jsonld-large.end-to-end",
    operation: () => parseWithDescriptors(sources.jsonLd, phase15Descriptors),
  },
  {
    id: "generated-functional-large-phase14-control",
    operation: () =>
      parseWithDescriptors(sources.functional, phase14Descriptors),
  },
  {
    id: "generated-functional-large-phase15",
    operation: () =>
      parseWithDescriptors(sources.functional, phase15Descriptors),
  },
  {
    id: "generated-mismatch-large-phase14-control",
    inputBytes: MISMATCH_INPUT_BYTES[2],
    operation: () => rejectMismatch(mismatchSources[2], phase14Descriptors),
  },
  {
    id: "generated-mismatch-1m-phase15-scale",
    inputBytes: MISMATCH_INPUT_BYTES[0],
    operation: () => rejectMismatch(mismatchSources[0], phase15Descriptors),
  },
  {
    id: "generated-mismatch-4m-phase15-scale",
    inputBytes: MISMATCH_INPUT_BYTES[1],
    operation: () => rejectMismatch(mismatchSources[1], phase15Descriptors),
  },
  {
    id: "generated-mismatch-large-phase15",
    inputBytes: MISMATCH_INPUT_BYTES[2],
    operation: () => rejectMismatch(mismatchSources[2], phase15Descriptors),
  },
];
// Keep the historical inventory unchanged for the format-comparison reader.
const quadBudgetRun = process.argv.includes("--quad-budget");
if (quadBudgetRun) {
  const count = 50_000,
    listLength = 256;
  const list = new StringDocumentSource(
    JSON.stringify({
      "@id": "urn:list:owner",
      "urn:list:items": {
        "@list": Array.from({ length: listLength }, (_, i) => "item-" + i),
      },
    }),
    { format: OWLDocumentFormats.JSON_LD },
  );
  const small = new StringDocumentSource(classDocument(5), {
    format: OWLDocumentFormats.JSON_LD,
  });
  for (const [name, behaviorProfileId, limit] of [
    ["normative-finite", "normative-v1", count],
    ["java-finite", "java-owlapi-5.5.1", count],
    ["java-unlimited", "java-owlapi-5.5.1", Infinity],
  ]) {
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId,
      maxQuads: limit,
      format: OWLDocumentFormats.JSON_LD,
    });
    const adapter = new JsonLdSyntaxAdapter();
    // Prove the complete accepted graph outside the timed operations.
    const proof = (await adapter.parse(sources.jsonLd, config)).dataset;
    const expected = new Set(
      Array.from(
        { length: count },
        (_, i) => "urn:owlapi-js:benchmark:jsonld#Class" + i,
      ),
    );
    for (const quad of proof) {
      if (
        !expected.delete(quad.subject.value) ||
        quad.graph.termType !== "DefaultGraph" ||
        quad.predicate.value !==
          "http://www.w3.org/1999/02/22-rdf-syntax-ns#type" ||
        quad.object.value !== "http://www.w3.org/2002/07/owl#Class"
      )
        throw new Error("Unexpected class graph");
    }
    if (expected.size) throw new Error("Incomplete class graph");
    benchmarks.push(
      {
        id: name + ".syntax-to-rdf",
        operation: async () => {
          if (
            (await adapter.parse(sources.jsonLd, config)).dataset.size !== count
          )
            throw new Error("Incomplete RDF result");
        },
      },
      {
        id: name + ".end-to-end",
        operation: async () => {
          const m = new OWLOntologyManager({ behaviorProfileId });
          const o = await m.loadOntologyFromOntologyDocument(
            sources.jsonLd,
            config,
          );
          if (o.getAxiomCount() !== count)
            throw new Error("Incomplete class ontology");
        },
      },
      {
        id: name + ".rdf-list",
        operation: async () => {
          if (
            (await adapter.parse(list, config)).dataset.size !==
            2 * listLength + 1
          )
            throw new Error("Incomplete RDF list");
        },
      },
    );
    if (Number.isFinite(limit))
      benchmarks.push({
        id: name + ".first-excess",
        operation: async () => {
          try {
            await new OWLOntologyManager({
              behaviorProfileId,
            }).loadOntologyFromOntologyDocument(
              small,
              config.with({ maxQuads: 4 }),
            );
          } catch (error) {
            if (error.code === "RESOURCE_LIMIT_EXCEEDED" && error.limit === 4)
              return;
            throw error;
          }
          throw new Error(
            "The quad budget did not reject the fifth declaration",
          );
        },
      });
  }
}
const results = [];
for (const benchmark of benchmarks) {
  for (let index = 0; index < WARMUP_COUNT; index += 1) {
    await sample(benchmark.operation);
  }
  const measurements = [];
  for (let index = 0; index < RUN_COUNT; index += 1) {
    measurements.push(await sample(benchmark.operation));
  }
  results.push({
    id: benchmark.id,
    ...(benchmark.inputBytes === undefined
      ? {}
      : { inputBytes: benchmark.inputBytes }),
    measurements,
    median: {
      maxEventLoopDelayMs: median(
        measurements.map(({ maxEventLoopDelayMs }) => maxEventLoopDelayMs),
      ),
      peakHeapBytes: median(
        measurements.map(({ peakHeapBytes }) => peakHeapBytes),
      ),
      peakHeapDeltaBytes: median(
        measurements.map(({ peakHeapDeltaBytes }) => peakHeapDeltaBytes),
      ),
      retainedHeapDeltaBytes: median(
        measurements.map(
          ({ retainedHeapDeltaBytes }) => retainedHeapDeltaBytes,
        ),
      ),
      ...medianEventLoopTimes(measurements),
    },
  });
}

const resultById = new Map(results.map((result) => [result.id, result]));
const phase15MismatchResults = [
  resultById.get("generated-mismatch-1m-phase15-scale"),
  resultById.get("generated-mismatch-4m-phase15-scale"),
  resultById.get("generated-mismatch-large-phase15"),
];
const boundedDetectionSamples = phase15MismatchResults.map(
  ({ inputBytes, median }) => ({
    inputBytes,
    peakHeapDeltaBytes: median.peakHeapDeltaBytes,
    wallMs: median.wallMs,
  }),
);
const { scale: boundedDetectionScale, ...boundedDetectionPair } =
  evaluateBoundedDetectionGate({
    baseline: ACCEPTED_PHASE14_MISMATCH,
    candidate: resultById.get("generated-mismatch-large-phase15").median,
    scaleSamples: boundedDetectionSamples,
  });
const boundedDetectionAcceptance = Object.freeze({
  baseline: Object.freeze({
    ...ACCEPTED_PHASE14_MISMATCH,
    id: "phase14.accepted.generated-mismatch-large",
  }),
  pair: Object.freeze(boundedDetectionPair),
  pass: boundedDetectionPair.pass,
  scale: Object.freeze({
    ...boundedDetectionScale,
    samples: Object.freeze(boundedDetectionSamples),
  }),
});

const packageLock = readFileSync(
  new URL("../package-lock.json", import.meta.url),
);
console.log(
  JSON.stringify(
    {
      environment: {
        architecture: process.arch,
        cpu: cpus()[0]?.model,
        logicalCpuCount: cpus().length,
        node: process.version,
        nodeArguments: process.execArgv,
        os: `${process.platform} ${release()}`,
        packageLockSha256: createHash("sha256")
          .update(packageLock)
          .digest("hex"),
        totalMemoryBytes: totalmem(),
      },
      firstUse: {
        inputBytes: Buffer.byteLength(fixtures.firstUse),
        measurement: firstUse,
        path: "manager -> first conditional jsonld.js load -> direct RDF/JS -> graph policy -> shared RDF-to-OWL",
      },
      gates: {
        boundedDetection: boundedDetectionAcceptance,
      },
      measuredOn: new Date().toISOString(),
      protocol: {
        aggregation: "median",
        fixture: {
          bytes: Buffer.byteLength(fixtures.jsonLdLarge),
          count: 50_000,
          id: "generated-jsonld-large",
        },
        garbageCollectionRequestedBeforeEachRun:
          typeof globalThis.gc === "function",
        heapSamplingIntervalMs: SAMPLE_INTERVAL_MS,
        measuredRuns: RUN_COUNT,
        warmups: WARMUP_COUNT,
      },
      results,
      schemaVersion: 1,
    },
    null,
    2,
  ),
);

if (!boundedDetectionAcceptance.pass) {
  process.exitCode = 1;
}
