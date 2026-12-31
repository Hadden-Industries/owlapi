import { Buffer } from "node:buffer";
import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("jsonld");
}

const { StringDocumentSource } = direct ? {} : await import("../io/index.js");
const { OWLDocumentFormats } = direct
  ? {}
  : await import("../formats/index.js");
const { OWLOntologyLoaderConfiguration } = direct
  ? {}
  : await import("../model/owlOntologyLoaderConfiguration.js");
const { OWLOntologyManager } = direct
  ? {}
  : await import("../model/owlOntologyManager.js");
const { JsonLdSyntaxAdapter } = direct
  ? {}
  : await import("../internal/parsing/jsonld/jsonLdSyntaxAdapter.js");

const { phase14Descriptors, phase15Descriptors } = direct
  ? {}
  : await import("./benchmarkParserRegistries.mjs");
const { descriptorManager, rejectMismatch } = direct
  ? {}
  : await import("./benchmarkParserControls.mjs");
const { sha256 } = direct
  ? {}
  : await import("./owlapi-reference/comparison-evidence.mjs");
const { loadPreparedDocument } = direct
  ? {}
  : await import("./owlapi-reference/comparison-load.mjs");

const MISMATCH_INPUT_BYTES = Object.freeze([1_048_576, 4_194_304, 16_777_216]);
const classDocument = (count) =>
  JSON.stringify(
    Array.from({ length: count }, (_, index) => ({
      "@id": `urn:owlapi-js:benchmark:jsonld#Class${index}`,
      "@type": "http://www.w3.org/2002/07/owl#Class",
    })),
  );

// Checkout-only adapter and phase registries. Keep the optional proof after
// first use so that it cannot preload the conditional JSON-LD dependency.
export function setupJsonLd({
  argv = process.argv,
  Source = StringDocumentSource,
  Adapter = JsonLdSyntaxAdapter,
  Manager = OWLOntologyManager,
  Registry,
} = {}) {
  const count = 50_000;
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
  const inputSha256 = {
    firstUse: sha256(fixtures.firstUse),
    fixture: sha256(fixtures.jsonLdLarge),
    functional: sha256(functionalLarge),
  };
  const mismatchSources = Object.freeze(
    MISMATCH_INPUT_BYTES.map((inputBytes) => {
      const text = "x".repeat(inputBytes);
      inputSha256[`mismatch${inputBytes}`] = sha256(text);
      return new Source(text, {
        documentIRI: `urn:owlapi-js:benchmark:mismatch:${inputBytes}`,
      });
    }),
  );
  const sources = Object.freeze({
    firstUse: new Source(fixtures.firstUse, {
      contentType: "application/ld+json",
      documentIRI: "urn:owlapi-js:benchmark:jsonld:first-use",
    }),
    functional: new Source(functionalLarge),
    jsonLd: new Source(fixtures.jsonLdLarge, {
      contentType: "application/ld+json",
      documentIRI: "urn:owlapi-js:benchmark:jsonld:large",
    }),
  });

  const load = (id, source, descriptors) => ({
    id,
    unit: "axioms",
    async operation() {
      const ontology = await loadPreparedDocument(
        descriptorManager(descriptors, Manager, Registry),
        source,
      );
      const size = ontology.getAxioms().size;
      if (!Number.isSafeInteger(size) || size <= 0)
        throw new Error("The JSON-LD benchmark produced no OWL axioms");
      return size;
    },
  });
  const mismatch = (suffix, index, descriptors) => ({
    id: `generated-mismatch-${suffix}`,
    unit: "refusals",
    inputBytes: MISMATCH_INPUT_BYTES[index],
    operation: () =>
      rejectMismatch(
        descriptorManager(descriptors, Manager, Registry),
        mismatchSources[index],
        "The JSON-LD mismatch benchmark unexpectedly parsed",
      ),
  });
  const workloads = [
    {
      id: "generated-jsonld-large.syntax-to-rdf",
      unit: "quads",
      async operation() {
        const { dataset } = await new Adapter().parse(sources.jsonLd);
        const size = dataset.size;
        if (size !== count)
          throw new Error(
            "The JSON-LD syntax benchmark produced the wrong size",
          );
        return size;
      },
    },
    load(
      "generated-jsonld-large.end-to-end",
      sources.jsonLd,
      phase15Descriptors,
    ),
    load(
      "generated-functional-large-phase14-control",
      sources.functional,
      phase14Descriptors,
    ),
    load(
      "generated-functional-large-phase15",
      sources.functional,
      phase15Descriptors,
    ),
    mismatch("large-phase14-control", 2, phase14Descriptors),
    mismatch("1m-phase15-scale", 0, phase15Descriptors),
    mismatch("4m-phase15-scale", 1, phase15Descriptors),
    mismatch("large-phase15", 2, phase15Descriptors),
  ];

  async function prepareWorkloads(reportProof) {
    const listLength = 256;
    const listText = JSON.stringify({
      "@id": "urn:list:owner",
      "urn:list:items": {
        "@list": Array.from({ length: listLength }, (_, i) => "item-" + i),
      },
    });
    const smallText = classDocument(5);
    inputSha256.list = sha256(listText);
    inputSha256.small = sha256(smallText);
    const list = new Source(listText, { format: OWLDocumentFormats.JSON_LD });
    const small = new Source(smallText, {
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
      const adapter = new Adapter();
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
      await reportProof?.({
        inputKey: "fixture",
        profile: {
          behaviorProfileId,
          maxQuads: Number.isFinite(limit) ? limit : "unlimited",
        },
        expectedConsumption: count,
      });
      workloads.push(
        {
          id: name + ".syntax-to-rdf",
          unit: "quads",
          operation: async () => {
            const size = (await adapter.parse(sources.jsonLd, config)).dataset
              .size;
            if (size !== count) throw new Error("Incomplete RDF result");
            return size;
          },
        },
        {
          id: name + ".end-to-end",
          unit: "axioms",
          operation: async () => {
            const m = new Manager({ behaviorProfileId });
            const o = await loadPreparedDocument(m, sources.jsonLd, config);
            const size = o.getAxiomCount();
            if (size !== count) throw new Error("Incomplete class ontology");
            return size;
          },
        },
        {
          id: name + ".rdf-list",
          unit: "quads",
          operation: async () => {
            const size = (await adapter.parse(list, config)).dataset.size;
            if (size !== 2 * listLength + 1)
              throw new Error("Incomplete RDF list");
            return size;
          },
        },
      );
      if (Number.isFinite(limit))
        workloads.push({
          id: name + ".first-excess",
          unit: "refusals",
          operation: async () => {
            try {
              await loadPreparedDocument(
                new Manager({ behaviorProfileId }),
                small,
                config.with({ maxQuads: 4 }),
              );
            } catch (error) {
              if (error.code === "RESOURCE_LIMIT_EXCEEDED" && error.limit === 4)
                return 1;
              throw error;
            }
            throw new Error(
              "The quad budget did not reject the fifth declaration",
            );
          },
        });
    }
  }
  return {
    sampling: "jsonld-event-loop",
    inputSha256,
    fixture: {
      bytes: Buffer.byteLength(fixtures.jsonLdLarge),
      count,
      id: "generated-jsonld-large",
    },
    firstUse: {
      ...load(
        "generated-jsonld-first-use",
        sources.firstUse,
        phase15Descriptors,
      ),
      inputBytes: Buffer.byteLength(fixtures.firstUse),
      path: "manager -> first conditional jsonld.js load -> direct RDF/JS -> graph policy -> shared RDF-to-OWL",
    },
    prepareWorkloads: argv.includes("--quad-budget")
      ? prepareWorkloads
      : undefined,
    workloads,
  };
}

export { setupJsonLd as setupParserProgram };
