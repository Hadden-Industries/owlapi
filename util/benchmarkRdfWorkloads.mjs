import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import { StringDocumentSource } from "../io/index.js";
import {
  descriptorManager,
  rejectMismatch,
} from "./benchmarkParserControls.mjs";
import { sha256 } from "./owlapi-reference/comparison-evidence.mjs";
import { loadPreparedDocument } from "./owlapi-reference/comparison-load.mjs";

const require = createRequire(import.meta.url);

// Checkout-only N3 adapters and frozen parser registries. No parser or manager
// is created until its own operation, including the cold default-manager load.
export function setupRdfWorkloads(
  spec,
  {
    fixtures = require("./generate-owlapi-benchmark-fixtures.cjs"),
    Source = StringDocumentSource,
    createAdapter = spec.createAdapter,
    managers = spec.managers,
    Manager,
    Registry,
  } = {},
) {
  const { format, label, extension, path, control, current } = spec;
  const count = 50_000;
  const id = `generated-${format}-large`;
  const generate = fixtures.generateBenchmarkFixture;
  const functionalText = control && generate("functional", { count });
  const mismatchText = control && generate("mismatch", { bytes: 16_777_216 });
  const firstText = generate(format, { count: 100 });
  const largeText = generate(format, { count });
  const first = new Source(firstText, {
    documentIRI: `urn:owlapi-js:benchmark:${format}:first-use`,
    fileName: `first-use.${extension}`,
  });
  const functional = control && new Source(functionalText);
  const mismatch = control && new Source(mismatchText);
  const large = new Source(largeText, {
    documentIRI: `urn:owlapi-js:benchmark:${format}:large`,
    fileName: `${id}.${extension}`,
  });
  const manager = (phase) =>
    phase
      ? descriptorManager(phase.descriptors, Manager, Registry)
      : managers.createOWLOntologyManager();
  const load = (name, source, phase) => ({
    id: name,
    unit: "axioms",
    async operation() {
      const ontology = await loadPreparedDocument(manager(phase), source);
      const size = ontology.getAxioms().size;
      if (!Number.isSafeInteger(size) || size <= 0)
        throw new Error(
          phase
            ? `The ${label} benchmark produced no OWL axioms`
            : `The ${label} end-to-end benchmark produced no axioms`,
        );
      return size;
    },
  });
  const workloads = [
    ...[16_384, 65_536, 262_144].map((chunkSize) => ({
      chunkSize,
      id: `${id}.syntax-to-rdf.chunk-${chunkSize}`,
      unit: "quads",
      async operation() {
        const { dataset } = await createAdapter({ chunkSize }).parse(large);
        const size = dataset.size;
        if (!Number.isSafeInteger(size) || size <= 0)
          throw new Error(`The ${label} syntax benchmark produced no quads`);
        return size;
      },
    })),
    { chunkSize: 65_536, ...load(`${id}.end-to-end`, large, current) },
  ];
  const inputSha256 = {
    firstUse: sha256(firstText),
    fixture: sha256(largeText),
  };
  if (control) {
    inputSha256.functional = sha256(functionalText);
    inputSha256.mismatch = sha256(mismatchText);
    const phases = [control, current];
    const suffix = (entry) =>
      `phase${entry.phase}${entry === control ? "-control" : ""}`;
    workloads.push(
      ...phases.map((entry) =>
        load(`generated-functional-large-${suffix(entry)}`, functional, entry),
      ),
      ...phases.map((entry) => ({
        id: `generated-mismatch-large-${suffix(entry)}`,
        unit: "refusals",
        operation: () =>
          rejectMismatch(
            manager(entry),
            mismatch,
            `The ${label} mismatch benchmark unexpectedly parsed`,
          ),
      })),
    );
  }
  return {
    sampling: "event-loop",
    inputSha256,
    fixture: {
      bytes: Buffer.byteLength(largeText),
      count,
      generator: fixtures.GENERATOR_VERSION,
      id,
    },
    firstUse: {
      ...load(`generated-${format}-first-use`, first, current),
      inputBytes: Buffer.byteLength(firstText),
      path,
    },
    workloads,
  };
}
