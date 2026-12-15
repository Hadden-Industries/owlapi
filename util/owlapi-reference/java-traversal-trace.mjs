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

const key = (hint) => hint?.key ?? hint ?? "auto";
const digest = (text) => createHash("sha256").update(text).digest("hex");
const route = () => ({
  candidates: [],
  attempted: [],
  builtins: [],
  readers: [],
  chunks: [],
  digests: [],
  phase: "selection",
});

// Turtle and TriG share the same adapter class. On this disposable trace
// only, ask that exact adapter to parse a TriG-only statement. The Turtle
// grammar must decline it with its own syntax diagnostic.
export async function observeGrammar(parse, adapter, source, configuration) {
  const text = "GRAPH <urn:g> { <urn:a> <urn:b> <urn:c> . }";
  const metadata = {
    documentIRI: source.getDocumentIRI(),
    format: source.getFormat(),
    contentType: source.getContentType(),
    fileName: source.getFileName(),
  };
  const control =
    source instanceof StreamDocumentSource
      ? new StreamDocumentSource(function* () {
          const bytes = new TextEncoder().encode(text);
          for (let i = 0; i < bytes.length; i += 7)
            yield bytes.subarray(i, i + 7);
        }, metadata)
      : new StringDocumentSource(text, metadata);
  try {
    await parse.call(adapter, control, configuration);
    return "accepted named graph";
  } catch (error) {
    if (error.code !== "OWL_SYNTAX_ERROR") throw error;
    return error.syntax;
  }
}

// Observe the normalized source at the real syntax adapter. Keep the same
// receiver, methods and transaction. The first call observes inputs only.
// The independent trace additionally inspects registrations and wraps the
// private reconstruction boundary to locate a refusal.
export async function traceRdfLoads(load, { effects = true } = {}) {
  const primary = route();
  let active = primary,
    attempt,
    input,
    dataset,
    provisional,
    index;
  const restore = [];
  const grammarChecks = [];
  function entered(receiver, Type, descriptor) {
    active.attempted.push(descriptor.id);
    active.builtins.push(
      attempt?.descriptor === descriptor &&
        Object.getPrototypeOf(receiver) === Type.prototype,
    );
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
          current.format = key(source.getFormat() ?? config.format);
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
    observe(
      StringDocumentSource.prototype,
      "getText",
      (read) =>
        function () {
          const text = read.call(this);
          if (this === input) active.digests.push(digest(text));
          return text;
        },
    );
    observe(
      StreamDocumentSource.prototype,
      "openBytes",
      (read) =>
        function (signal) {
          const bytes = read.call(this, signal);
          if (this !== input) return bytes;
          const current = active;
          return (async function* () {
            const hash = createHash("sha256");
            const sizes = [];
            for await (const chunk of bytes) {
              hash.update(chunk);
              sizes.push(chunk.byteLength);
              yield chunk;
            }
            current.digests.push(hash.digest("hex"));
            current.chunks = sizes;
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
            entered(this, Parser, descriptor);
            return parse.apply(this, args);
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
            entered(this, Adapter, descriptor);
            const current = active;
            const hashes = [];
            input = source;
            const before = current.digests;
            current.digests = hashes;
            current.chunks = [];
            try {
              const result = await parse.call(
                this,
                source,
                configuration,
                ...rest,
              );
              dataset = Adapter === N3SyntaxAdapter ? result.dataset : result;
              if (Adapter === N3SyntaxAdapter)
                grammarChecks.push(async () => {
                  current.grammar = await observeGrammar(
                    parse,
                    this,
                    source,
                    configuration,
                  );
                });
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
              });
              provisional = index?.getOntologyByDocumentIRI(
                source.getDocumentIRI(),
              );
              current.readers.push(descriptor.id);
              return result;
            } catch (error) {
              current.digests = before;
              throw error;
            } finally {
              input = undefined;
            }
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
          current.baseIRI = args[1].baseIRI;
          current.retrievalIRI = args[1].documentIRI;
          const config = args[1].configuration;
          current.reconstruction = {
            profile: config.getBehaviorProfileId(),
            parsingMode: config.parsingMode,
            loadAnnotationAxioms: config.loadAnnotationAxioms,
            collectWarnings: config.collectWarnings,
          };
          if (!effects) return prepare.apply(this, args);
          const prepared = await prepare.apply(this, args);
          observe(
            prepared,
            "reconstruct",
            (reconstruct) =>
              async function (...params) {
                current.phase = "reconstruction";
                const result = await reconstruct.apply(this, params);
                current.phase = "publication";
                return result;
              },
          );
          current.phase = "discovery";
          return prepared;
        },
    );
    const row = await load({
      effects,
      registered(value) {
        primary.registered = value;
      },
      start(managerIndex, preloaded, options) {
        index = managerIndex;
        primary.preload = preloaded.map(
          (o) => o.getOntologyID().ontologyIRI.value,
        );
        primary.explicitOptions = options !== undefined;
      },
      refusal(error) {
        if (effects && error.ontology)
          primary.rejectedAttempt =
            !!provisional && error.ontology === provisional;
        active = primary.retry = route();
        provisional = undefined;
        attempt = undefined;
        dataset = undefined;
      },
    });
    // Do not probe a grammar until the corresponding load and any retry
    // have returned. It cannot change the measured input or manager result.
    for (const check of grammarChecks) await check();
    return { row, primary };
  } finally {
    for (const undo of restore.reverse()) undo();
  }
}

export function verifyReader(trace, id, format) {
  const explicit = format !== "auto";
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
  assert.equal(trace.transfer, true, "Missing RDF build receiver");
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
  if (id === "turtle") assert.equal(trace.grammar, "Turtle");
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

export function verifyRetry(trace, documentIRI, { effects = true } = {}) {
  verifyReader(trace, "turtle", "turtle");
  assert.equal(trace.documentIRI, documentIRI);
  assert.equal(trace.transport, "string");
  if (effects) assert.equal(trace.phase, "publication");
  assert.equal(trace.profile, "java-owlapi-5.5.1");
  assert.equal(trace.parsingMode, "compatible");
  assert.equal(trace.collectWarnings, true);
  assert.equal(trace.loadAnnotationAxioms, true);
  assert.deepEqual(trace.digests, [
    digest("<urn:retry:C> a <http://www.w3.org/2002/07/owl#Class> ."),
  ]);
}
