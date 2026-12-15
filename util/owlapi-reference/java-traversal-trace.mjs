import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { StringDocumentSource, StreamDocumentSource } from "../../index.js";
import { OWLParserRegistry } from "../../internal/parsing/parserRegistry.js";
import { RdfToOwlTranslator } from "../../internal/mapping/rdfToOwlTranslator.js";
import { N3SyntaxAdapter } from "../../internal/parsing/rdf/n3SyntaxAdapter.js";
import { RdfXmlSyntaxAdapter } from "../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js";
import { OWLXMLParser } from "../../internal/parsing/owlxml/parser.js";
import { OWLFunctionalSyntaxOWLParser } from "../../internal/parsing/functional/parser.js";
import { turtleParserDescriptor } from "../../internal/parsing/turtle/descriptor.js";
import { rdfXmlParserDescriptor } from "../../internal/parsing/rdfxml/descriptor.js";
import { owlXmlParserDescriptor } from "../../internal/parsing/owlxml/descriptor.js";
import { functionalSyntaxParserDescriptor } from "../../internal/parsing/functional/descriptor.js";
import {
  captureGrammar,
  captureXmlProvider,
} from "./java-traversal-grammar.mjs";
import { retryText } from "./java-traversal-effects.mjs";

const key = (hint) => hint?.key ?? hint ?? "auto";
const digest = (text) => createHash("sha256").update(text).digest("hex");
const route = () => ({
  candidates: [],
  attempted: [],
  attemptInputs: [],
  builtins: [],
  readers: [],
  chunks: [],
  digests: [],
  phase: "selection",
});

// A failed observation invalidates the trace. It must not replace the real
// manager outcome or cause the manager to retry an otherwise successful load.
function record(current, observe) {
  try {
    observe();
  } catch (error) {
    (current.observationErrors ??= []).push({
      name: error?.name,
      message: error?.message ?? String(error),
    });
  }
}

// Observe one manager and its retry, with the original receivers, parser
// transactions and inputs. The uninstrumented control runs separately.
export async function traceRdfLoads(load) {
  const primary = route();
  let active = primary,
    attempt,
    input,
    dataset,
    provisional,
    index;
  const restore = [];
  async function measure(receiver, Type, descriptor, source, invoke) {
    const current = active;
    current.attempted.push(descriptor.id);
    current.builtins.push(
      attempt?.descriptor === descriptor &&
        Object.getPrototypeOf(receiver) === Type.prototype,
    );
    const evidence = {
      parser: descriptor.id,
      transport: source instanceof StreamDocumentSource ? "stream" : "string",
      documents: [],
      reads: [],
    };
    current.attemptInputs.push(evidence);
    const streams = [];
    input = {
      source,
      reads: evidence.reads,
      documents: evidence.documents,
      streams,
    };
    try {
      if (Type === RdfXmlSyntaxAdapter)
        return await captureXmlProvider(evidence, invoke);
      if (Type === N3SyntaxAdapter)
        return await captureGrammar(current, invoke);
      return await invoke();
    } finally {
      input = undefined;
      // Some readers can decline before EOF without polling the iterator
      // again. Finalize the consumed prefix at the end of the actual call.
      for (const [read, hash] of streams) read.digest = hash.digest("hex");
      if (Type === RdfXmlSyntaxAdapter) {
        current.xmlProvider = evidence.xmlProvider;
        current.xmlReceivers = evidence.xmlReceivers;
        current.xmlBaseIRI = evidence.xmlBaseIRI;
      }
    }
  }
  function observe(proto, method, wrap) {
    const original = proto[method];
    proto[method] = wrap(original);
    restore.push(() => {
      proto[method] = original;
    });
  }
  try {
    observe(
      OWLParserRegistry.prototype,
      "resolveCandidates",
      (resolve) =>
        function (source, config, ...rest) {
          const candidates = resolve.call(this, source, config, ...rest);
          const current = active;
          record(current, () => {
            current.format = key(source.getFormat() ?? config.format);
          });
          return (function* () {
            for (const candidate of candidates) {
              if (candidate.eligible) {
                attempt = candidate;
                current.candidates.push(candidate.descriptor.id);
              }
              yield candidate;
            }
          })();
        },
    );
    for (const Source of [StringDocumentSource, StreamDocumentSource]) {
      observe(
        Source.prototype,
        "getDocumentIRI",
        (get) =>
          function () {
            const iri = get.call(this);
            if (this === input?.source)
              input.documents.push(iri?.value ?? null);
            return iri;
          },
      );
    }
    observe(
      StringDocumentSource.prototype,
      "getText",
      (read) =>
        function () {
          const text = read.call(this);
          if (this === input?.source)
            input.reads.push({
              digest: digest(text),
              bytes: Buffer.byteLength(text),
              chunks: [],
              complete: true,
            });
          return text;
        },
    );
    observe(
      StreamDocumentSource.prototype,
      "openBytes",
      (read) =>
        function (signal) {
          const bytes = read.call(this, signal);
          if (this !== input?.source) return bytes;
          const hash = createHash("sha256");
          const evidence = { bytes: 0, chunks: [], complete: false };
          input.reads.push(evidence);
          input.streams.push([evidence, hash]);
          return (async function* () {
            for await (const chunk of bytes) {
              hash.update(chunk);
              evidence.bytes += chunk.byteLength;
              evidence.chunks.push(chunk.byteLength);
              yield chunk;
            }
            evidence.complete = true;
          })();
        },
    );
    // Record entry before the parser can decline. Keep the actual factory,
    // receiver and manager transaction, including private RDF preparations.
    for (const [Parser, descriptor] of [
      [OWLXMLParser, owlXmlParserDescriptor],
      [OWLFunctionalSyntaxOWLParser, functionalSyntaxParserDescriptor],
    ]) {
      observe(
        Parser.prototype,
        "parse",
        (parse) =>
          function (...args) {
            return measure(this, Parser, descriptor, args[0], () =>
              parse.apply(this, args),
            );
          },
      );
    }
    for (const [Adapter, descriptor] of [
      [N3SyntaxAdapter, turtleParserDescriptor],
      [RdfXmlSyntaxAdapter, rdfXmlParserDescriptor],
    ]) {
      observe(
        Adapter.prototype,
        "parse",
        (parse) =>
          async function (source, configuration, ...rest) {
            const current = active;
            const result = await measure(
              this,
              Adapter,
              descriptor,
              source,
              () => parse.call(this, source, configuration, ...rest),
            );
            const { reads } = current.attemptInputs.at(-1);
            current.digests = reads.map((read) => read.digest);
            current.chunks = reads[0]?.chunks ?? [];
            dataset = Adapter === N3SyntaxAdapter ? result.dataset : result;
            current.javaGraph = dataset?.usesJavaRdfHandlerOrder;
            current.readers.push(descriptor.id);
            record(current, () =>
              Object.assign(current, {
                builtin:
                  attempt?.descriptor === descriptor &&
                  this.constructor === Adapter,
                explicit: attempt?.ordering?.explicit,
                detection: attempt?.detection?.reasonCode,
                adapter: Adapter.name,
                transport:
                  source instanceof StreamDocumentSource ? "stream" : "string",
                documentIRI: source.getDocumentIRI().value,
                effectiveFormat: key(
                  source.getFormat() ?? configuration.format,
                ),
                profile: configuration.getBehaviorProfileId(),
                parsingMode: configuration.parsingMode,
                loadAnnotationAxioms: configuration.loadAnnotationAxioms,
                collectWarnings: configuration.collectWarnings,
              }),
            );
            record(current, () => {
              provisional = index.getOntologyByDocumentIRI(
                source.getDocumentIRI(),
              );
              current.provisional =
                !!provisional && index.hasOntology(provisional);
            });
            return result;
          },
      );
    }
    observe(
      RdfToOwlTranslator.prototype,
      "prepare",
      (prepare) =>
        async function (...args) {
          const current = active;
          current.phase = "preparation";
          current.preparedDataset =
            dataset !== undefined && args[0] === dataset;
          dataset = undefined;
          current.transfer = args[2];
          record(current, () => {
            current.baseIRI = args[1].baseIRI;
            current.retrievalIRI = args[1].documentIRI;
            const config = args[1].configuration;
            current.reconstruction = {
              profile: config.getBehaviorProfileId(),
              parsingMode: config.parsingMode,
              loadAnnotationAxioms: config.loadAnnotationAxioms,
              collectWarnings: config.collectWarnings,
            };
          });
          const prepared = await prepare.apply(this, args);
          record(current, () =>
            observe(
              prepared,
              "reconstruct",
              (reconstruct) =>
                async function (...params) {
                  current.phase = "reconstruction";
                  current.reconstructionTransfer = params[2];
                  const result = await reconstruct.apply(this, params);
                  current.phase = "publication";
                  return result;
                },
            ),
          );
          current.phase = "discovery";
          return prepared;
        },
    );
    const row = await load({
      registered(value) {
        primary.registered = value;
      },
      start(managerIndex, preloaded, options) {
        index = managerIndex;
        record(primary, () => {
          primary.preload = preloaded.map(
            (o) => o.getOntologyID().ontologyIRI?.value ?? null,
          );
        });
        primary.explicitOptions = options !== undefined;
      },
      refusal(error) {
        if (error.ontology)
          primary.rejectedAttempt =
            !!provisional && error.ontology === provisional;
        active = primary.retry = route();
        provisional = undefined;
        attempt = undefined;
        dataset = undefined;
      },
    });
    return { row, primary };
  } finally {
    for (const undo of restore.reverse()) record(primary, undo);
  }
}

function verifyRoute(trace, id, format) {
  const explicit = format !== "auto";
  assert.deepEqual(
    trace.observationErrors ?? [],
    [],
    "Incomplete manager observation",
  );
  assert.deepEqual(trace.readers, [id], "Unexpected RDF reader");
  assert.equal(trace.builtin, true, "Substituted RDF factory");
  assert.deepEqual(trace.reconstruction, {
    profile: trace.profile,
    parsingMode: trace.parsingMode,
    loadAnnotationAxioms: trace.loadAnnotationAxioms,
    collectWarnings: trace.collectWarnings,
  });
  assert.deepEqual(
    trace.builtins,
    trace.attempted.map(() => true),
    "Substituted parser attempt",
  );
  assert.deepEqual(
    trace.attempted,
    trace.candidates,
    "Unexpected parser execution",
  );
  assert.equal(trace.preparedDataset, true, "Unexpected RDF preparation input");
  assert.equal(trace.javaGraph, true, "Unexpected RDF graph policy");
  assert.equal(trace.provisional, true, "Missing provisional ontology");
  assert.equal(trace.digests.length, 1, "Expected one complete adapter read");
  assert.equal(trace.transfer, true, "Missing RDF build receiver");
  if (trace.registered !== undefined) assert.equal(trace.phase, "publication");
  if (trace.phase === "publication" || trace.phase === "reconstruction")
    assert.equal(
      trace.reconstructionTransfer,
      true,
      "Missing reconstruction build receiver",
    );
  assert.equal(
    trace.baseIRI,
    trace.documentIRI,
    "Unexpected reconstruction base",
  );
  assert.equal(
    trace.retrievalIRI,
    trace.documentIRI,
    "Unexpected reconstruction document",
  );
  if (id === "turtle") {
    assert.equal(
      trace.grammarError,
      undefined,
      "Incomplete grammar observation",
    );
    assert.equal(trace.grammar, "Turtle");
    assert.equal(
      trace.grammarBaseIRI,
      trace.documentIRI,
      "Unexpected grammar base",
    );
    assert.deepEqual(trace.grammarFormats, ["text/turtle"]);
  }
  assert.equal(
    trace.adapter,
    id === "rdf-xml" ? RdfXmlSyntaxAdapter.name : N3SyntaxAdapter.name,
  );
  assert.equal(trace.format, format);
  assert.equal(trace.effectiveFormat, format);
  assert.equal(trace.explicit, explicit);
  assert.equal(
    trace.detection,
    explicit ? "EXPLICIT_FORMAT" : "JAVA_FACTORY_ORDER",
  );
  assert.deepEqual(
    trace.attempted,
    explicit || id === "rdf-xml"
      ? [id]
      : ["rdf-xml", "owl-xml", "owl-functional", "turtle"],
  );
}

function verifyInputs(trace, text, transport, partition) {
  const expected = Buffer.from(text);
  assert.deepEqual(
    trace.attemptInputs.map((x) => x.parser),
    trace.attempted,
  );
  for (const [index, attempt] of trace.attemptInputs.entries()) {
    const { parser, reads } = attempt;
    const reason = "Unexpected normalized input for " + parser;
    assert.equal(attempt.transport, transport, reason);
    if (parser === "rdf-xml") {
      assert.equal(
        attempt.xmlProviderError,
        undefined,
        "Incomplete RDF/XML provider observation",
      );
      assert.equal(
        attempt.xmlProvider,
        "RdfXmlParser",
        "Unexpected RDF/XML provider",
      );
      assert.equal(attempt.xmlReceivers, 1, "Ambiguous RDF/XML provider");
      assert.equal(
        attempt.xmlBaseIRI,
        trace.documentIRI,
        "Unexpected RDF/XML parser base",
      );
      assert.equal(
        trace.xmlBaseIRI,
        attempt.xmlBaseIRI,
        "Inconsistent RDF/XML parser base",
      );
      assert.equal(
        trace.xmlProvider,
        attempt.xmlProvider,
        "Inconsistent RDF/XML provider",
      );
      assert.equal(
        trace.xmlReceivers,
        attempt.xmlReceivers,
        "Inconsistent RDF/XML receiver count",
      );
    }
    assert.deepEqual(
      [...new Set(attempt.documents)],
      [trace.documentIRI],
      "Unexpected attempt document for " + parser,
    );
    assert.ok(reads.length, reason);
    for (const read of reads) {
      assert.ok(
        Number.isSafeInteger(read.bytes) &&
          read.bytes > 0 &&
          read.bytes <= expected.length,
        reason,
      );
      assert.equal(typeof read.complete, "boolean", reason);
      if (index === trace.attemptInputs.length - 1 || transport === "string")
        assert.equal(read.complete, true, reason);
      if (read.complete) assert.equal(read.bytes, expected.length, reason);
      assert.equal(
        read.digest,
        digest(expected.subarray(0, read.bytes)),
        reason,
      );
      assert.deepEqual(
        read.chunks,
        partition.slice(0, read.chunks.length),
        reason,
      );
      if (transport === "stream")
        assert.equal(
          read.chunks.reduce((sum, n) => sum + n, 0),
          read.bytes,
          reason,
        );
    }
  }
}

export function verifyReader(trace, id, format, entry) {
  verifyRoute(trace, id, format);
  const [, sha, , , , , transport, , partition] = JSON.parse(entry.key);
  assert.equal(digest(entry.request.text), sha, "Unexpected fixture bytes");
  verifyInputs(trace, entry.request.text, transport, partition);
}

export function verifyRetry(trace, documentIRI) {
  verifyRoute(trace, "turtle", "turtle");
  verifyInputs(trace, retryText, "string", []);
  assert.equal(trace.documentIRI, documentIRI);
  assert.equal(trace.transport, "string");
  assert.equal(trace.phase, "publication");
  assert.equal(trace.profile, "java-owlapi-5.5.1");
  assert.equal(trace.parsingMode, "compatible");
  assert.equal(trace.collectWarnings, true);
  assert.equal(trace.loadAnnotationAxioms, true);
  assert.deepEqual(trace.digests, [digest(retryText)]);
}
