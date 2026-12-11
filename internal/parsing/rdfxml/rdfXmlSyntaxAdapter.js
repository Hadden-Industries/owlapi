import {
  DEFAULT_CHUNK_SIZE,
  MAX_TIMER_DELAY_MS,
  blankNodeKeys,
} from "../rdf/streamPrimitives.js";
import { RDF_NAMESPACE, XML_NAMESPACE } from "../../rdfjs/vocabulary.js";
import { resolveIriReference } from "../iriResolution.js";
import {
  OWLAPIError,
  OWLSyntaxError,
  ResourceLimitError,
} from "../../../io/errors.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/owlOntologyLoaderConfiguration.js";
import { rdfDataFactory } from "../../rdfjs/environment.js";
import {
  XmlReadError,
  xmlParseErrorFromReader,
} from "../xml/xmlDiagnostics.js";
import { xmlProcessingPolicy } from "../xml/xmlProcessingPolicy.js";
import { recordSourceStatementCount } from "../../rdfjs/sourceStatementCount.js";
import { StreamDocumentSource } from "../../../io/streamDocumentSource.js";
import {
  prepareRdfXmlInput,
  recordRdfXmlRoot,
} from "./rdfXmlStreamPreparation.js";
import { CompactRdfGraph } from "../../rdfjs/compactRdfGraph.js";
import {
  CooperativeTurn,
  eventLoopTurn,
  monotonicNow,
} from "../../eventLoopTurn.js";
import { abortReason } from "../../loading/awaitAbortableOperation.js";

const RDF_XML_LITERAL = RDF_NAMESPACE + "XMLLiteral";
const textEncoder = new TextEncoder();

const normalizeConfiguration = (configuration) =>
  configuration instanceof OWLOntologyLoaderConfiguration
    ? configuration
    : new OWLOntologyLoaderConfiguration(configuration);

const resourceLimit = (message, resource, limit, observed, details = {}) => {
  throw new ResourceLimitError(message, {
    ...details,
    limit,
    observed,
    resource,
  });
};

const parsedPrefixes = new WeakMap();
const documentBases = new WeakMap();
export const readRdfXmlSourcePrefixes = (dataset) =>
  new Map(parsedPrefixes.get(dataset) ?? []);
export const readRdfXmlDocumentBase = (dataset) => documentBases.get(dataset);

class ExecutionController {
  #configuration;
  #startedAt;
  #turn;

  constructor(configuration) {
    this.#configuration = configuration;
    this.#startedAt = monotonicNow();
    this.#turn = new CooperativeTurn(this.#startedAt);
  }

  elapsedMs() {
    return monotonicNow() - this.#startedAt;
  }

  remainingTimeoutMs() {
    return Math.max(0, this.#configuration.timeoutMs - this.elapsedMs());
  }

  timeoutError() {
    return new ResourceLimitError("The RDF/XML parsing timeout was exceeded", {
      limit: this.#configuration.timeoutMs,
      observed: Math.ceil(this.elapsedMs()),
      resource: "timeoutMs",
    });
  }

  check() {
    const { signal, timeoutMs } = this.#configuration;
    if (signal?.aborted) {
      throw abortReason(signal, "The RDF/XML parse was aborted");
    }
    if (timeoutMs === Infinity) return;
    const elapsed = this.elapsedMs();
    if (elapsed > timeoutMs) {
      resourceLimit(
        "The RDF/XML parsing timeout was exceeded",
        "timeoutMs",
        timeoutMs,
        Math.ceil(elapsed),
      );
    }
  }

  checkQuad(quadCount) {
    const { signal, timeoutMs } = this.#configuration;
    if (signal?.aborted) {
      throw abortReason(signal, "The RDF/XML parse was aborted");
    }
    if (timeoutMs === Infinity) return;
    if (quadCount === 1 || quadCount % 64 === 0) {
      const elapsed = this.elapsedMs();
      if (elapsed > timeoutMs) {
        resourceLimit(
          "The RDF/XML parsing timeout was exceeded",
          "timeoutMs",
          timeoutMs,
          Math.ceil(elapsed),
        );
      }
    }
  }

  async cooperate() {
    this.check();
    if (this.#turn.due()) {
      await this.#turn.wait();
      this.check();
    }
  }
}

/** Keep the native quad fast path and normalize terms from an injected provider. */
function rdfXmlQuadNormalizer(nextLiteral, generatedLiterals) {
  const seenTerms = nextLiteral ? new WeakMap() : undefined;
  return (quad) => {
    const object = quad?.object;
    if (
      !nextLiteral &&
      quad?.termType === "Quad" &&
      (quad.subject.termType === "NamedNode" ||
        quad.subject.termType === "BlankNode") &&
      quad.predicate.termType === "NamedNode" &&
      quad.graph.termType === "DefaultGraph" &&
      (object.termType === "NamedNode" ||
        object.termType === "BlankNode" ||
        (object.termType === "Literal" &&
          !object.language &&
          !object.direction))
    )
      return quad;

    const normalized = rdfDataFactory.fromQuad(quad);
    if (
      !nextLiteral ||
      object?.termType !== "Literal" ||
      object.datatype?.value !== RDF_XML_LITERAL ||
      (generatedLiterals && !generatedLiterals.has(object))
    )
      return normalized;
    let canonicalValue;
    if (seenTerms.has(object)) canonicalValue = seenTerms.get(object);
    else {
      canonicalValue = nextLiteral();
      seenTerms.set(object, canonicalValue);
    }
    return canonicalValue === undefined
      ? normalized
      : rdfDataFactory.quad(
          normalized.subject,
          normalized.predicate,
          rdfDataFactory.literal(
            canonicalValue,
            rdfDataFactory.namedNode(RDF_XML_LITERAL),
          ),
          normalized.graph,
        );
  };
}

// The maintained comparison parser exposes these callbacks on its RDF/XML
// parser. The writable-stream contract alone does not require these hooks.
function stockComparisonParser(Parser, generatedLiterals) {
  const prototype = Parser.prototype;
  if (
    Parser.RDF !== RDF_NAMESPACE ||
    ![
      "onTagResource",
      "onTagProperty",
      "valueToUri",
      "uriToNamedNode",
      "createLiteral",
    ].every((name) => typeof prototype[name] === "function")
  )
    return undefined;

  const bases = new WeakMap();
  const scopedAttribute = (tag, uri, local) =>
    Object.values(tag.attributes).find(
      (attribute) => attribute.uri === uri && attribute.local === local,
    );
  const recordBase = (parser, tag, frame, parent) => {
    const inherited = parent ? bases.get(parent) : parser.baseIRI;
    const authored = scopedAttribute(tag, XML_NAMESPACE, "base");
    const base = authored
      ? resolveIriReference(authored.value, inherited ?? "")
      : inherited;
    bases.set(frame, base);
    return base;
  };

  return class extends Parser {
    #datatype;

    onTagResource(tag, frame, parent, root) {
      recordBase(this, tag, frame, parent);
      return super.onTagResource(tag, frame, parent, root);
    }

    onTagProperty(tag, frame, parent) {
      const base = recordBase(this, tag, frame, parent);
      const datatype = scopedAttribute(tag, RDF_NAMESPACE, "datatype");
      const parseType = scopedAttribute(tag, RDF_NAMESPACE, "parseType");
      let attributes = tag.attributes;
      if (
        parseType &&
        !["Literal", "Collection", "Resource"].includes(parseType.value)
      )
        attributes = {
          ...attributes,
          [parseType.name]: { ...parseType, value: "Literal" },
        };
      if (datatype) {
        const iri = resolveIriReference(datatype.value, base ?? "");
        if (iri !== undefined) {
          // Use the effective authored base only for this datatype. Other
          // stock property references still pass through the original resolver.
          attributes = {
            ...attributes,
            [datatype.name]: { ...datatype, value: iri },
          };
          this.#datatype = { frame, iri };
        }
      }
      try {
        return super.onTagProperty({ ...tag, attributes }, frame, parent);
      } finally {
        this.#datatype = undefined;
      }
    }

    valueToUri(value, frame) {
      if (this.#datatype?.frame === frame && this.#datatype.iri === value) {
        // Stock's only earlier call in this property hook is for an rdf:ID
        // fragment. Resource references are resolved after the attribute loop.
        this.#datatype = undefined;
        return this.uriToNamedNode(value);
      }
      return super.valueToUri(value, frame);
    }

    createLiteral(value, frame) {
      const literal = super.createLiteral(value, frame);
      if (frame.childrenTagsToString) generatedLiterals.add(literal);
      return literal;
    }
  };
}

const validateTokenLength = (value, termType, configuration) => {
  // UTF-8 needs at most three bytes per UTF-16 code unit (a surrogate pair
  // needs four bytes for two units). Only encode terms near the byte limit;
  // admission and the exact observed byte count still use the native encoder.
  if (!value || value.length <= configuration.maxTokenLength / 3) {
    return;
  }
  const observed = textEncoder.encode(value).byteLength;
  if (observed > configuration.maxTokenLength) {
    resourceLimit(
      "An RDF/XML term exceeded the token byte limit",
      "maxTokenLength",
      configuration.maxTokenLength,
      observed,
      { termType },
    );
  }
};

const validateTermLength = (term, configuration) => {
  if (!term || term.termType === "DefaultGraph") {
    return;
  }
  if (term.termType === "Quad") {
    validateTermLength(term.subject, configuration);
    validateTermLength(term.predicate, configuration);
    validateTermLength(term.object, configuration);
    validateTermLength(term.graph, configuration);
    return;
  }
  validateTokenLength(term.value, term.termType, configuration);
  if (term.termType === "Literal") {
    validateTermLength(term.datatype, configuration);
    validateTokenLength(term.language, "LanguageTag", configuration);
    validateTokenLength(term.direction, "BaseDirection", configuration);
  }
};

const parserLocation = (message) => {
  const normalized = String(message || "");
  const explicit = normalized.match(/line\s+(\d+)\s+column\s+(\d+)/iu);
  if (explicit) {
    return {
      column: Number.parseInt(explicit[2], 10),
      line: Number.parseInt(explicit[1], 10),
    };
  }
  const compact = normalized.match(/(?:^|\s)(\d+):(\d+):/u);
  return compact
    ? {
        column: Number.parseInt(compact[2], 10),
        line: Number.parseInt(compact[1], 10),
      }
    : {};
};

/** Translate only syntax faults, retaining typed parser and budget errors. */
function normalizeParserFailure(cause, configuration, { rootWrapper }) {
  if (cause instanceof XmlReadError) {
    const message = cause.parserMessage;
    return xmlParseErrorFromReader(
      cause,
      configuration.sourceLocations,
      message === "The XML closing tag does not match its open element" ||
        message === "The XML start tag has no name" ||
        message === "The XML markup is not terminated"
        ? message
        : undefined,
    );
  }
  if (cause?.code || cause?.name === "AbortError" || cause instanceof TypeError)
    return cause;

  const details = configuration.sourceLocations
    ? parserLocation(cause?.message)
    : {};
  if (
    rootWrapper &&
    details.line === rootWrapper.line &&
    details.column >= rootWrapper.column + rootWrapper.length
  )
    details.column -= rootWrapper.length;
  return new OWLSyntaxError("The RDF/XML document is not valid RDF/XML", {
    ...details,
    cause,
    parserMessage: String(cause?.message || cause),
  });
}

const defaultImplementationLoader = () => import("./rdfXmlParser.js");

export class RdfXmlSyntaxAdapter {
  #chunkSize;
  #loadImplementation;

  constructor({
    chunkSize = DEFAULT_CHUNK_SIZE,
    loadImplementation = defaultImplementationLoader,
  } = {}) {
    if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
      throw new RangeError("chunkSize must be a positive safe integer");
    }
    if (typeof loadImplementation !== "function") {
      throw new TypeError("loadImplementation must be a function");
    }
    this.#chunkSize = chunkSize;
    this.#loadImplementation = loadImplementation;
  }

  /** Read the source identity once before the asynchronous parser is opened. */
  async parse(source, configuration = {}) {
    const config = normalizeConfiguration(configuration);
    const execution = new ExecutionController(config);
    const streamed = source instanceof StreamDocumentSource;
    if (
      (!streamed && typeof source?.getText !== "function") ||
      typeof source?.getDocumentIRI !== "function"
    )
      throw new TypeError(
        "source must implement the OWL document-source contract",
      );

    execution.check();
    const sourceText = streamed ? undefined : source.getText();
    if (!streamed && typeof sourceText !== "string")
      throw new TypeError("RDF/XML source text must be a string");
    const documentIRI = source.getDocumentIRI()?.value || "";
    if (!streamed && sourceText.length * 3 > config.maxInputBytes) {
      const observed = textEncoder.encode(sourceText).byteLength;
      if (observed > config.maxInputBytes)
        resourceLimit(
          "The RDF/XML input byte limit was exceeded",
          "maxInputBytes",
          config.maxInputBytes,
          observed,
        );
    }
    return this.#parse(source, sourceText, documentIRI, config, execution);
  }

  async #parse(source, sourceText, documentIRI, configuration, execution) {
    const implementation = await this.#loadImplementation();
    const Parser = implementation?.RdfXmlParser;
    execution.check();
    if (typeof Parser !== "function") {
      throw new TypeError(
        "The RDF/XML implementation must export RdfXmlParser",
      );
    }
    const Bundled =
      this.#loadImplementation === defaultImplementationLoader
        ? Parser
        : (await defaultImplementationLoader()).RdfXmlParser;
    execution.check();
    const foreign = Parser !== Bundled;
    const generatedLiterals = foreign ? new WeakSet() : undefined;
    const Stock = foreign
      ? stockComparisonParser(Parser, generatedLiterals)
      : undefined;
    const metadata = { namespaces: new Map() };
    const streamAbort = new AbortController();
    const classifications = [];
    let classificationIndex = 0;
    const normalizeQuad = rdfXmlQuadNormalizer(
      foreign
        ? () => {
            const value = classifications[classificationIndex++];
            if (classificationIndex >= classifications.length) {
              classifications.length = 0;
              classificationIndex = 0;
            }
            return value;
          }
        : undefined,
      Stock && generatedLiterals,
    );

    const Provider = Stock ?? Parser;
    const parser = new Provider({
      allowDuplicateRdfIds: false,
      baseIRI: documentIRI,
      dataFactory: rdfDataFactory,
      defaultGraph: rdfDataFactory.defaultGraph(),
      parseUnsupportedVersions: false,
      strict: true,
      trackPosition: sourceText === undefined || configuration.sourceLocations,
      validateUri: true,
      ...(!foreign && {
        maxTokenLength: configuration.maxTokenLength,
        xmlOptions: {
          ...xmlProcessingPolicy(configuration),
          maxXmlNestingDepth: configuration.maxXmlNestingDepth,
          sourceLocations: configuration.sourceLocations,
          check: () => execution.check(),
          stripBom: false,
        },
        onRoot: (frame) => recordRdfXmlRoot(frame, documentIRI, metadata),
      }),
    });
    if (
      !parser ||
      typeof parser.on !== "function" ||
      typeof parser.write !== "function" ||
      typeof parser.end !== "function" ||
      typeof parser.destroy !== "function"
    ) {
      throw new TypeError(
        "The RDF/XML implementation must provide a writable RDF/JS quad stream",
      );
    }
    // An injected implementation can explicitly opt into write callbacks.
    // Other writers use their original text and backpressure interface.
    const acknowledgesWrites =
      foreign && implementation.acknowledgesWrites === true;

    const dataset = new CompactRdfGraph();
    const blankNodes = new Set();
    const signal = configuration.signal;
    let emittedQuads = 0;
    let adapterFailure;
    let parserFailure;
    let terminalInputFailure;
    let sourceShutdown;
    let writerFinishing = false;
    let writerClosed = false;
    let parserEnded = false;
    let writerStopped = false;
    let succeeded = false;
    let rejectCompletion;
    let outstandingWrites = 0;
    let writeFailed = false;
    let waitingForWrites;
    let drainGeneration = 0;
    let waitingForDrain;
    let writerCloseTimer;
    const hasPendingWrites = () =>
      outstandingWrites !== 0 || parser.writableLength > 0;
    const failureFromWriter = (error) => {
      if (!sourceShutdown) return error;
      const { cause, notifying, destroyedDuringNotification, writerError } =
        sourceShutdown;
      const reportedDuringShutdown =
        notifying || (writerError !== undefined && error === writerError);
      if (
        (reportedDuringShutdown && !hasPendingWrites() && !writeFailed) ||
        error === cause ||
        (error?.cause !== undefined && error.cause === cause)
      )
        return cause;
      if (
        (notifying || destroyedDuringNotification) &&
        (error?.name === "AbortError" ||
          error?.code === "ABORT_ERR" ||
          error?.code === "ERR_STREAM_DESTROYED")
      )
        return cause;
      if (
        error?.code === "ERR_STREAM_DESTROYED" &&
        (parser.errored === undefined || parser.errored === null)
      )
        return cause;
      return error;
    };
    const rejectParserWork = (error) => {
      waitingForWrites?.reject(error);
      waitingForDrain?.reject(error);
      rejectCompletion(error);
    };
    const onAbort = () => {
      if (adapterFailure === undefined && parserFailure === undefined) {
        adapterFailure = abortReason(signal, "The RDF/XML parse was aborted");
        streamAbort.abort(adapterFailure);
        rejectParserWork(adapterFailure);
        parser.destroy(adapterFailure);
      }
    };
    const rememberParserFailure = (error) => {
      const failure = failureFromWriter(error);
      if (
        parserFailure === undefined &&
        (!sourceShutdown || failure !== sourceShutdown.cause)
      )
        parserFailure = failure;
      return parserFailure === undefined ? failure : parserFailure;
    };
    const settleClosedWriter = () => {
      if (writerStopped) return;
      writerStopped = true;
      const recorded = parser.errored;
      if (
        writerFinishing &&
        parserEnded &&
        !hasPendingWrites() &&
        !waitingForWrites &&
        !waitingForDrain &&
        (recorded === undefined || recorded === null)
      )
        return;
      if (adapterFailure !== undefined) rejectParserWork(adapterFailure);
      else if (parserFailure !== undefined) rejectParserWork(parserFailure);
      else if (recorded !== undefined && recorded !== null)
        rejectParserWork(rememberParserFailure(recorded));
      else if (terminalInputFailure)
        rejectParserWork(terminalInputFailure.cause);
      else if (signal?.aborted) onAbort();
      else {
        const message =
          hasPendingWrites() || waitingForDrain
            ? "The RDF/XML provider closed during a write"
            : "The RDF/XML provider closed before parsing completed";
        adapterFailure = new OWLAPIError(message, "ERR_STREAM_PREMATURE_CLOSE");
        streamAbort.abort(adapterFailure);
        rejectParserWork(adapterFailure);
      }
    };
    const observeDestroyedWriter = () => {
      if (
        writerStopped ||
        (!hasPendingWrites() && !waitingForWrites && !waitingForDrain)
      )
        return;
      // Some writable streams suppress their close event.
      const recorded = parser.errored;
      if (
        writerClosed ||
        parser.closed === true ||
        (parser.destroyed && recorded !== undefined && recorded !== null)
      )
        settleClosedWriter();
      else if (waitingForWrites && !parser.destroyed && !hasPendingWrites()) {
        const waiter = waitingForWrites;
        waitingForWrites = undefined;
        waiter.resolve();
      } else if (writerCloseTimer === undefined)
        writerCloseTimer = globalThis.setTimeout(() => {
          writerCloseTimer = undefined;
          observeDestroyedWriter();
        }, 25);
    };
    const writeValidatedText = (text) => {
      if (!acknowledgesWrites) return parser.write(text);
      outstandingWrites++;
      return parser.write(text, (error) => {
        if (error) {
          writeFailed = true;
          const failure = rememberParserFailure(error);
          if (parserFailure !== undefined) {
            streamAbort.abort(failure);
            rejectParserWork(failure);
          }
        }
        outstandingWrites--;
        observeDestroyedWriter();
      });
    };
    const checkWriterFailure = () => {
      if (adapterFailure !== undefined) throw adapterFailure;
      if (parserFailure !== undefined) throw parserFailure;
    };
    const waitForWrittenPrefix = (waitForTeardown = false) => {
      checkWriterFailure();
      if (writerStopped || (!waitForTeardown && !hasPendingWrites()))
        return undefined;
      return new Promise((resolve, reject) => {
        waitingForWrites = { resolve, reject };
        observeDestroyedWriter();
      });
    };
    const waitForDrainAfter = (generation) => {
      checkWriterFailure();
      if (writerStopped || drainGeneration !== generation) return undefined;
      return new Promise((resolve, reject) => {
        waitingForDrain = { resolve, reject };
        observeDestroyedWriter();
      });
    };
    const completion = new Promise((resolve, reject) => {
      rejectCompletion = reject;
      parser.on("data", (quad) => {
        if (adapterFailure !== undefined) {
          return;
        }
        try {
          emittedQuads += 1;
          execution.checkQuad(emittedQuads);
          if (emittedQuads > configuration.maxQuads) {
            resourceLimit(
              "The RDF/XML quad limit was exceeded",
              "maxQuads",
              configuration.maxQuads,
              emittedQuads,
            );
          }
          const normalizedQuad = normalizeQuad(quad);
          validateTermLength(normalizedQuad.subject, configuration);
          blankNodeKeys(normalizedQuad.subject, blankNodes);
          validateTermLength(normalizedQuad.predicate, configuration);
          blankNodeKeys(normalizedQuad.predicate, blankNodes);
          validateTermLength(normalizedQuad.object, configuration);
          blankNodeKeys(normalizedQuad.object, blankNodes);
          validateTermLength(normalizedQuad.graph, configuration);
          blankNodeKeys(normalizedQuad.graph, blankNodes);
          if (blankNodes.size > configuration.maxBlankNodes) {
            resourceLimit(
              "The RDF/XML blank-node limit was exceeded",
              "maxBlankNodes",
              configuration.maxBlankNodes,
              blankNodes.size,
            );
          }
          dataset.add(normalizedQuad);
        } catch (error) {
          adapterFailure = error;
          rejectParserWork(error);
          parser.destroy(error);
        }
      });
      parser.on("error", (error) => {
        if (succeeded) return;
        writerStopped = true;
        const failure = rememberParserFailure(error);
        streamAbort.abort(failure);
        rejectParserWork(failure);
      });
      if (foreign) {
        parser.once("close", () => {
          writerClosed = true;
          settleClosedWriter();
        });
        parser.on("drain", () => {
          drainGeneration++;
          const waiter = waitingForDrain;
          waitingForDrain = undefined;
          waiter?.resolve();
          observeDestroyedWriter();
        });
      }
      parser.once("end", () => {
        parserEnded = true;
        resolve();
      });
    });
    completion.catch(() => {});

    let timeoutId;
    const scheduleWatchdog = () => {
      const delay = Math.min(
        execution.remainingTimeoutMs(),
        MAX_TIMER_DELAY_MS,
      );
      timeoutId = globalThis.setTimeout(() => {
        if (adapterFailure !== undefined || parserFailure !== undefined) {
          return;
        }
        if (execution.remainingTimeoutMs() > 0) {
          scheduleWatchdog();
          return;
        }
        adapterFailure = execution.timeoutError();
        streamAbort.abort(adapterFailure);
        rejectParserWork(adapterFailure);
        parser.destroy(adapterFailure);
      }, delay);
    };
    if (configuration.timeoutMs !== Infinity) scheduleWatchdog();
    signal?.addEventListener("abort", onAbort, { once: true });

    let callingParser = false;
    try {
      execution.check();
      const input = prepareRdfXmlInput({
        source,
        sourceText,
        documentIRI,
        chunkSize: this.#chunkSize,
        configuration,
        signal: streamAbort.signal,
        execution,
        metadata,
        foreign,
        noteLiteral: (value) => classifications.push(value),
        stock: Boolean(Stock),
      });
      for await (const chunk of input) {
        execution.check();
        if (chunk !== undefined) {
          const inputFailure = foreign ? chunk.failure : undefined;
          callingParser = true;
          if (foreign) {
            terminalInputFailure = inputFailure;
            try {
              const previousDrain = drainGeneration;
              const acceptsMore =
                chunk.text === undefined ||
                writerClosed ||
                parser.destroyed ||
                writeValidatedText(chunk.text);
              // Start the write first. Signal before awaiting a writer that
              // may depend on the producer's cancellation to acknowledge it.
              if (inputFailure && sourceText === undefined) {
                // A synchronous transform can consume the whole queue while
                // its successful acknowledgement is still scheduled.
                if (
                  chunk.text !== undefined &&
                  parser.writableLength === 0 &&
                  !parser.destroyed
                )
                  await eventLoopTurn();
                const recorded = parser.errored;
                if (recorded !== undefined && recorded !== null)
                  rememberParserFailure(recorded);
                if (
                  !streamAbort.signal.aborted &&
                  !parser.destroyed &&
                  parserFailure === undefined
                )
                  sourceShutdown = {
                    cause: inputFailure.cause,
                    notifying: true,
                  };
                streamAbort.abort(
                  parserFailure === undefined
                    ? inputFailure.cause
                    : parserFailure,
                );
                if (sourceShutdown) {
                  sourceShutdown.notifying = false;
                  sourceShutdown.destroyedDuringNotification = parser.destroyed;
                  if (parser.destroyed)
                    sourceShutdown.writerError = parser.errored;
                }
                // Release the reader so even a producer that ignores its
                // signal can run cancellation before the writer acknowledges.
                void input.return().catch(() => {});
              }
              observeDestroyedWriter();
              if (writerClosed || parser.destroyed) {
                // A synchronous writer can finish its prefix and destroy
                // itself in response to our signal without emitting close.
                const finishedBeforeShutdown =
                  inputFailure &&
                  sourceShutdown?.destroyedDuringNotification &&
                  !hasPendingWrites();
                if (!finishedBeforeShutdown) await waitForWrittenPrefix(true);
              } else if (!inputFailure) {
                if (!acceptsMore) await waitForDrainAfter(previousDrain);
              } else if (!parser.writableCorked) {
                // A provider controls when to release its own corks. A
                // terminal fault can proceed with the diagnostics available.
                if (!acceptsMore && !acknowledgesWrites)
                  await waitForDrainAfter(previousDrain);
                else await waitForWrittenPrefix();
              }
            } catch (error) {
              // Stop the producer before for-await closes its input iterator.
              streamAbort.abort(error);
              if (!inputFailure || error !== inputFailure.cause) throw error;
            } finally {
              waitingForWrites = undefined;
              waitingForDrain = undefined;
            }
            if (inputFailure) {
              const recorded = parser.errored;
              if (recorded !== undefined && recorded !== null)
                rememberParserFailure(recorded);
            }
          } else {
            parser.writeTokens(chunk);
          }
          callingParser = false;
          if (adapterFailure !== undefined) throw adapterFailure;
          if (
            parserFailure !== undefined &&
            parserFailure !== inputFailure?.cause
          )
            throw parserFailure;
          if (inputFailure) throw inputFailure.cause;
        }
        await execution.cooperate();
      }
      execution.check();
      callingParser = true;
      if (foreign && (writerClosed || parser.destroyed))
        await waitForWrittenPrefix(true);
      writerFinishing = true;
      parser.end();
      callingParser = false;
      await completion;
      if (foreign) {
        await waitForWrittenPrefix();
        const recorded = parser.errored;
        if (recorded !== undefined && recorded !== null)
          rememberParserFailure(recorded);
        checkWriterFailure();
      }
      execution.check();
      dataset.seal();
      execution.check();
      recordSourceStatementCount(dataset, emittedQuads);
      if (metadata.baseIRI !== undefined)
        documentBases.set(dataset, metadata.baseIRI);
      parsedPrefixes.set(
        dataset,
        [...metadata.namespaces].map(([name, namespace]) => [
          `${name}:`,
          namespace,
        ]),
      );
      succeeded = true;
      return dataset;
    } catch (cause) {
      try {
        if (adapterFailure !== undefined) throw adapterFailure;
        if (
          signal?.aborted &&
          parserFailure === undefined &&
          !terminalInputFailure
        )
          throw abortReason(signal, "The RDF/XML parse was aborted");
        if (
          callingParser ||
          cause instanceof XmlReadError ||
          (parserFailure !== undefined && cause === parserFailure)
        )
          throw normalizeParserFailure(cause, configuration, metadata);
        throw cause;
      } finally {
        if (!parser.destroyed) parser.destroy();
      }
    } finally {
      if (!succeeded) streamAbort.abort();
      globalThis.clearTimeout(writerCloseTimer);
      globalThis.clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
