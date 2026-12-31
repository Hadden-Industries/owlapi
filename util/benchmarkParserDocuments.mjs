import { createRequire } from "node:module";
import { OWLManager } from "../index.js";
import { OWLParserRegistry } from "../internal/parsing/parserRegistry.js";
import { StringDocumentSource } from "../io/index.js";
import { OWLOntologyManager } from "../model/owlOntologyManager.js";
import { sha256 } from "./owlapi-reference/comparison-evidence.mjs";
import { loadPreparedDocument } from "./owlapi-reference/comparison-load.mjs";

const require = createRequire(import.meta.url);

export function descriptorManager(
  descriptors,
  Manager = OWLOntologyManager,
  Registry = OWLParserRegistry,
) {
  return new Manager({ registry: new Registry(descriptors) });
}

export function rejectMismatch(
  manager,
  source,
  message = "The parser registry accepted the mismatched fixture",
) {
  return expectMismatch(() => loadPreparedDocument(manager, source), message);
}

async function expectMismatch(load, message) {
  try {
    await load();
  } catch (error) {
    if (error?.code === "UNPARSABLE_ONTOLOGY") return 1;
    throw error;
  }
  throw new Error(message);
}

// Checkout-only workloads. Generate once in the program's native setup order.
// A completed load consumes one document. Never add a timed model traversal.
export function setupParserDocuments(
  describe,
  {
    fixtures = require("./generate-owlapi-benchmark-fixtures.cjs"),
    managers = OWLManager,
    Manager = OWLOntologyManager,
    Registry = OWLParserRegistry,
    Source = StringDocumentSource,
  } = {},
) {
  const generator = fixtures.GENERATOR_VERSION;
  if (typeof generator !== "string" || !generator.trim())
    throw new Error("Missing parser fixture generator");

  function generate(type, options, size) {
    const text = fixtures.generateBenchmarkFixture(type, options);
    if (typeof text !== "string" || !text.length)
      throw new Error("Missing generated parser document");
    return { id: `generated-${type}${size}`, text, digest: sha256(text) };
  }

  const inputSha256 = {};
  function workload(document, suffix = "", descriptors) {
    const { id: base, text, digest, fileName, refusal, viaParse } = document;
    const id = base + suffix;
    if (Object.hasOwn(inputSha256, id))
      throw new Error("Duplicate parser workload");
    inputSha256[id] = digest;
    const createManager = descriptors
      ? () => descriptorManager(descriptors, Manager, Registry)
      : () => managers.createOWLOntologyManager();

    async function parse(source) {
      await loadPreparedDocument(createManager(), source);
      return 1;
    }
    // Shared KRSS syntax requires a filename. Wrap inside each operation.
    async function parseNamed() {
      await parse(new Source(text, { fileName }));
      return 1;
    }
    const load = () => parse(text);
    const reject = viaParse
      ? () => expectMismatch(load, refusal)
      : () => rejectMismatch(createManager(), text, refusal);
    return {
      id,
      unit: refusal ? "refusals" : "documents",
      operation: refusal ? reject : fileName ? parseNamed : load,
    };
  }

  const workloads = describe({
    large: (type, fileName) => ({
      ...generate(type, { count: 50_000 }, "-large"),
      fileName,
    }),
    depth: (type, depth, fileName) => ({
      ...generate(type + "-depth", { depth }, ""),
      fileName,
    }),
    mismatch: (subject = "parser registry", { viaParse = false } = {}) => ({
      viaParse,
      ...generate("mismatch", { bytes: 16_777_216 }, "-large"),
      refusal: `The ${subject} accepted the mismatched fixture`,
    }),
    load: (document) => workload(document),
    controls(registries, before, after, ...documents) {
      const previous = registries[`phase${before}Descriptors`];
      const current = registries[`phase${after}Descriptors`];
      if (
        !Number.isSafeInteger(before) ||
        before <= 0 ||
        after !== before + 1 ||
        !Array.isArray(previous) ||
        !previous.length ||
        !Array.isArray(current) ||
        !current.length ||
        previous === current
      )
        throw new Error("Invalid parser registry controls");
      return documents.flatMap((document) => [
        workload(document, `-phase${before}-control`, previous),
        workload(document, `-phase${after}`, current),
      ]);
    },
  });
  return { sampling: "heap", protocol: { generator }, inputSha256, workloads };
}
