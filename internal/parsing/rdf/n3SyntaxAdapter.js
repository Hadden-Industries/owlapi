import {
  DEFAULT_CHUNK_SIZE,
  MAX_TIMER_DELAY_MS,
  chunksOf,
  waitForDrain,
  blankNodeKeys,
  createParserGraph,
} from "./streamPrimitives.js";
import {
  OWLAPIError,
  OWLSyntaxError,
  ResourceLimitError,
} from "../../../io/errors.js";
import { StreamDocumentSource } from "../../../io/streamDocumentSource.js";
import { decodeStreamText } from "../streamByteReader.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/owlOntologyLoaderConfiguration.js";
import { rdfDataFactory } from "../../rdfjs/environment.js";
import { recordSourceStatementCount } from "../../rdfjs/sourceStatementCount.js";
import { CooperativeTurn, monotonicNow } from "../../eventLoopTurn.js";
import { abortReason } from "../../loading/awaitAbortableOperation.js";
import { utf8Length } from "../../utf8Length.js";

const TURTLE_MEDIA_TYPE = "text/turtle";
const N_TRIPLES_MEDIA_TYPE = "application/n-triples";
const N_QUADS_MEDIA_TYPE = "application/n-quads";
const TRIG_MEDIA_TYPE = "application/trig";
const EXACT_FORMAT_POLICIES = Object.freeze(
  new Map([
    [
      TURTLE_MEDIA_TYPE,
      Object.freeze({
        implementationFormat: TURTLE_MEDIA_TYPE,
        lexerOptions: Object.freeze({ n3: false }),
        syntaxName: "Turtle",
      }),
    ],
    [
      N_TRIPLES_MEDIA_TYPE,
      Object.freeze({
        implementationFormat: "N-Triples",
        lexerOptions: Object.freeze({ lineMode: true, n3: false }),
        syntaxName: "N-Triples",
      }),
    ],
    [
      N_QUADS_MEDIA_TYPE,
      Object.freeze({
        implementationFormat: "N-Quads",
        lexerOptions: Object.freeze({ lineMode: true, n3: false }),
        syntaxName: "N-Quads",
      }),
    ],
    [
      TRIG_MEDIA_TYPE,
      Object.freeze({
        implementationFormat: "TriG",
        lexerOptions: Object.freeze({ lineMode: false, n3: false }),
        syntaxName: "TriG",
      }),
    ],
  ]),
);

// The first-party lexer and grammar keep the token and quad streams of the
// N3.js parser that this adapter was written for, so an injected implementation
// such as N3.js itself still meets the same Lexer/StreamParser namespace
// contract, which the adapter verifies before any parser implementation is used.
const defaultImplementationLoader = () => import("./turtleFamily.js");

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

const abortError = (signal, syntaxName) =>
  abortReason(signal, `The ${syntaxName} parse was aborted`);

class ExecutionController {
  #configuration;
  #turn;
  #startedAt;
  #syntaxName;

  constructor(configuration, syntaxName) {
    this.#configuration = configuration;
    this.#syntaxName = syntaxName;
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
    return new ResourceLimitError(`${this.#syntaxName} parsing timed out`, {
      limit: this.#configuration.timeoutMs,
      observed: Math.ceil(this.elapsedMs()),
      resource: "timeoutMs",
    });
  }

  check() {
    const { signal, timeoutMs } = this.#configuration;
    if (signal?.aborted) {
      throw abortError(signal, this.#syntaxName);
    }
    if (timeoutMs === Infinity) return;
    const elapsed = this.elapsedMs();
    if (elapsed >= timeoutMs) {
      resourceLimit(
        `${this.#syntaxName} parsing timed out`,
        "timeoutMs",
        timeoutMs,
        Math.ceil(elapsed),
      );
    }
  }

  checkQuad(quadCount) {
    const { signal, timeoutMs } = this.#configuration;
    if (signal?.aborted) {
      throw abortError(signal, this.#syntaxName);
    }
    if (timeoutMs === Infinity) return;
    if (quadCount === 1 || quadCount % 64 === 0) {
      const elapsed = this.elapsedMs();
      if (elapsed >= timeoutMs) {
        resourceLimit(
          `${this.#syntaxName} parsing timed out`,
          "timeoutMs",
          timeoutMs,
          Math.ceil(elapsed),
        );
      }
    }
  }

  cooperate() {
    this.check();
    if (!this.#turn.due()) return undefined;
    return this.#turn.wait().then(() => this.check());
  }
}

const tokenBytesAboveLimit = (token, limit) => {
  const prefix = token?.prefix || "";
  const value = token?.value || "";
  const lexicalWidth =
    Number.isSafeInteger(token?.start) && Number.isSafeInteger(token?.end)
      ? Math.max(0, token.end - token.start)
      : 0;
  // UTF-8 uses at most three bytes per UTF-16 code unit. Only encode when
  // admission is uncertain; reported violations still carry the exact size.
  if (lexicalWidth <= limit && (prefix.length + value.length) * 3 <= limit)
    return undefined;
  const valueBytes = utf8Length(prefix + value);
  const observed = Math.max(valueBytes, lexicalWidth);
  return observed > limit ? observed : undefined;
};

const createBudgetedLexer = (
  Lexer,
  configuration,
  lexerOptions,
  syntaxName,
) => {
  const lexer = new Lexer(lexerOptions);
  if (!lexer || typeof lexer.tokenize !== "function") {
    throw new TypeError(
      "The N3 implementation Lexer must implement tokenize()",
    );
  }
  const { maxTokenCount, maxTokenLength } = configuration;
  if (maxTokenCount === Infinity && maxTokenLength === Infinity) {
    return lexer;
  }
  const lengthExceeded = (observed, tokenType) =>
    resourceLimit(
      `${syntaxName.startsWith("N-") ? "An" : "A"} ${syntaxName} token exceeded the token byte limit`,
      "maxTokenLength",
      maxTokenLength,
      observed,
      { tokenType },
    );
  // Injected lexers can still supply the original N3 token shapes. The native
  // lexer can enforce the length of the source spelling before emitting it.
  const limitRawLength =
    maxTokenLength !== Infinity && typeof lexer.limitTokenLength === "function";
  if (limitRawLength) lexer.limitTokenLength(maxTokenLength, lengthExceeded);
  const checkEmittedLength = maxTokenLength !== Infinity && !limitRawLength;
  if (maxTokenCount === Infinity && !checkEmittedLength) return lexer;
  const tokenize = lexer.tokenize.bind(lexer);
  let tokenCount = 0;

  lexer.tokenize = (input, callback) => {
    if (typeof callback !== "function") {
      throw new TypeError("The N3 stream parser must tokenize asynchronously");
    }
    let failed = false;
    return tokenize(input, (error, token) => {
      if (failed) {
        return;
      }
      if (error) {
        failed = true;
        callback(error);
        return;
      }
      try {
        if (token?.type !== "eof") {
          tokenCount += 1;
          if (tokenCount > maxTokenCount) {
            resourceLimit(
              `The ${syntaxName} lexer-token limit was exceeded`,
              "maxTokenCount",
              maxTokenCount,
              tokenCount,
            );
          }
          if (checkEmittedLength) {
            const observed = tokenBytesAboveLimit(token, maxTokenLength);
            if (observed !== undefined) lengthExceeded(observed, token.type);
          }
        }
        callback(null, token);
      } catch (cause) {
        failed = true;
        callback(cause);
      }
    });
  };
  return lexer;
};

const errorColumn = (cause) => {
  const token = cause?.context?.token;
  const previous = cause?.context?.previousToken;
  if (!Number.isSafeInteger(token?.start)) {
    return Number.isSafeInteger(previous?.end) ? previous.end + 1 : undefined;
  }
  if (
    token.line === previous?.line &&
    Number.isSafeInteger(previous.end) &&
    token.start < previous.end
  ) {
    return previous.end + 1;
  }
  return token.start + 1;
};

const normalizeParserFailure = (cause, configuration, syntaxName) => {
  if (
    cause?.code ||
    cause?.name === "AbortError" ||
    cause instanceof TypeError
  ) {
    return cause;
  }

  const { sourceLocations } = configuration;
  const column = sourceLocations ? errorColumn(cause) : undefined;
  const message = String(cause?.message || cause);
  const parserMessage = sourceLocations
    ? message
    : message.replace(/ on line \d+\.$/u, "");
  return new OWLSyntaxError(
    `The ${syntaxName} document is not valid ${syntaxName}`,
    {
      ...(sourceLocations && Number.isSafeInteger(cause?.context?.line)
        ? { line: cause.context.line }
        : {}),
      ...(column !== undefined ? { column } : {}),
      cause: sourceLocations ? cause : new Error(parserMessage),
      parserMessage,
      syntax: syntaxName,
    },
  );
};

const validateLiteralComponentLength = (
  component,
  termType,
  maxTokenLength,
  syntaxName,
) => {
  if (!component || component.length * 3 <= maxTokenLength) return;
  const componentBytes = utf8Length(component);
  if (componentBytes > maxTokenLength) {
    resourceLimit(
      `${syntaxName.startsWith("N-") ? "An" : "A"} ${syntaxName} literal component exceeded the token byte limit`,
      "maxTokenLength",
      maxTokenLength,
      componentBytes,
      { termType },
    );
  }
};

const validateTermLength = (term, configuration, syntaxName, nativeTerms) => {
  // The native lexer already charged the authored spelling. Its synthetic
  // blank-node scope belongs to the parser, not the document byte budget.
  if (
    !term ||
    term.termType === "DefaultGraph" ||
    (nativeTerms && term.termType === "BlankNode")
  ) {
    return;
  }
  if (term.termType === "Quad") {
    validateTermLength(term.subject, configuration, syntaxName, nativeTerms);
    validateTermLength(term.predicate, configuration, syntaxName, nativeTerms);
    validateTermLength(term.object, configuration, syntaxName, nativeTerms);
    validateTermLength(term.graph, configuration, syntaxName, nativeTerms);
    return;
  }
  const value = term.value || "";
  if (value.length * 3 > configuration.maxTokenLength) {
    const observed = utf8Length(value);
    if (observed > configuration.maxTokenLength) {
      resourceLimit(
        `An RDF term produced from ${syntaxName} exceeded the token byte limit`,
        "maxTokenLength",
        configuration.maxTokenLength,
        observed,
        { termType: term.termType },
      );
    }
  }
  if (term.termType === "Literal") {
    validateTermLength(term.datatype, configuration, syntaxName, nativeTerms);
    validateLiteralComponentLength(
      term.language,
      "LanguageTag",
      configuration.maxTokenLength,
      syntaxName,
    );
    validateLiteralComponentLength(
      term.direction,
      "BaseDirection",
      configuration.maxTokenLength,
      syntaxName,
    );
  }
};

const canonicalTerm = (term, syntaxName, nativeTerms = false) => {
  switch (term?.termType) {
    case "NamedNode":
      return nativeTerms ? term : rdfDataFactory.namedNode(term.value);
    case "BlankNode":
      return nativeTerms ? term : rdfDataFactory.blankNode(term.value);
    case "Literal":
      return rdfDataFactory.literal(
        term.value,
        term.language
          ? {
              direction: term.direction?.toLowerCase() || undefined,
              language: term.language.toLowerCase(),
            }
          : nativeTerms
            ? term.datatype
            : rdfDataFactory.namedNode(term.datatype.value),
      );
    case "DefaultGraph":
      return rdfDataFactory.defaultGraph();
    case "Quad":
      return rdfDataFactory.quad(
        canonicalTerm(term.subject, syntaxName, nativeTerms),
        canonicalTerm(term.predicate, syntaxName, nativeTerms),
        canonicalTerm(term.object, syntaxName, nativeTerms),
        canonicalTerm(term.graph, syntaxName, nativeTerms),
      );
    default:
      throw new TypeError(
        `The ${syntaxName} parser emitted an unsupported RDF/JS term: ${term?.termType}`,
      );
  }
};

const isSimpleNativeTerm = (term) => {
  const t = term?.termType;
  return t === "NamedNode" || t === "BlankNode";
};

const isSimpleNativeObject = (term) => {
  const t = term?.termType;
  return (
    t === "NamedNode" ||
    t === "BlankNode" ||
    (t === "Literal" && !term.language && !term.direction)
  );
};

const canonicalQuad = (
  quad,
  syntaxName,
  nativeTerms,
  forceDefaultGraph = false,
) => {
  if (quad?.termType !== "Quad") {
    throw new TypeError(`The ${syntaxName} parser emitted a non-quad value`);
  }
  if (
    nativeTerms &&
    isSimpleNativeTerm(quad.subject) &&
    isSimpleNativeTerm(quad.predicate) &&
    isSimpleNativeObject(quad.object) &&
    (quad.graph?.termType === "DefaultGraph" ||
      (!forceDefaultGraph && isSimpleNativeTerm(quad.graph)))
  ) {
    return quad;
  }
  return canonicalTerm(quad, syntaxName, nativeTerms);
};

export class N3SyntaxAdapter {
  #chunkSize;
  #implementationFormat;
  #lexerOptions;
  #loadImplementation;
  #mediaType;
  #syntaxName;

  constructor({
    chunkSize = DEFAULT_CHUNK_SIZE,
    loadImplementation = defaultImplementationLoader,
    mediaType,
    syntaxName,
  } = {}) {
    const formatPolicy = EXACT_FORMAT_POLICIES.get(mediaType);
    if (!formatPolicy || formatPolicy.syntaxName !== syntaxName) {
      throw new RangeError(
        "The N3 adapter requires a supported exact-format policy",
      );
    }
    if (typeof loadImplementation !== "function") {
      throw new TypeError("loadImplementation must be a function");
    }
    if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
      throw new RangeError("chunkSize must be a positive safe integer");
    }
    this.#chunkSize = chunkSize;
    this.#implementationFormat = formatPolicy.implementationFormat;
    this.#lexerOptions = formatPolicy.lexerOptions;
    this.#loadImplementation = loadImplementation;
    this.#mediaType = mediaType;
    this.#syntaxName = syntaxName;
  }

  async parse(source, configuration = {}) {
    const streamed = source instanceof StreamDocumentSource;
    if (
      !source ||
      (!streamed && typeof source.getText !== "function") ||
      typeof source.getDocumentIRI !== "function"
    ) {
      throw new TypeError(
        "source must implement the OWL document-source contract",
      );
    }

    const normalizedConfiguration = normalizeConfiguration(configuration);
    const execution = new ExecutionController(
      normalizedConfiguration,
      this.#syntaxName,
    );
    execution.check();
    const sourceText = streamed ? undefined : source.getText();
    if (!streamed && typeof sourceText !== "string") {
      throw new TypeError(`${this.#syntaxName} source text must be a string`);
    }
    // A UTF-16 code unit occupies at most three UTF-8 bytes. Only allocate an
    // encoding when that conservative bound cannot prove input admission.
    if (
      !streamed &&
      sourceText.length * 3 > normalizedConfiguration.maxInputBytes
    ) {
      const inputBytes = utf8Length(sourceText);
      if (inputBytes > normalizedConfiguration.maxInputBytes) {
        resourceLimit(
          `The ${this.#syntaxName} input byte limit was exceeded`,
          "maxInputBytes",
          normalizedConfiguration.maxInputBytes,
          inputBytes,
        );
      }
    }

    const implementation = await this.#loadImplementation();
    execution.check();
    if (
      typeof implementation?.Lexer !== "function" ||
      typeof implementation?.StreamParser !== "function"
    ) {
      throw new TypeError(
        "The N3 implementation must export Lexer and StreamParser",
      );
    }

    const bundled =
      this.#loadImplementation === defaultImplementationLoader
        ? implementation
        : await defaultImplementationLoader();
    execution.check();
    const nativeParser = implementation.StreamParser === bundled.StreamParser;
    const nativeBlankSpelling =
      nativeParser && implementation.Lexer === bundled.Lexer;
    const dataset = createParserGraph(normalizedConfiguration);
    const grammarOptions = nativeParser
      ? {
          maxBlankNodes: normalizedConfiguration.maxBlankNodes,
          maxTokenLength: normalizedConfiguration.maxTokenLength,
          maxTurtleNestingDepth: normalizedConfiguration.maxTurtleNestingDepth,
          ...(dataset.capturesJavaOccurrences && {
            onBlankAllocation: (term) => dataset.recordBlankAllocation(term),
          }),
        }
      : {};
    const parser = new implementation.StreamParser({
      ...grammarOptions,
      baseIRI: source.getDocumentIRI()?.value || "",
      factory: rdfDataFactory,
      format: this.#implementationFormat,
      lexer: createBudgetedLexer(
        implementation.Lexer,
        normalizedConfiguration,
        this.#lexerOptions,
        this.#syntaxName,
      ),
    });
    if (
      !parser ||
      typeof parser.on !== "function" ||
      typeof parser.write !== "function" ||
      typeof parser.end !== "function" ||
      typeof parser.destroy !== "function"
    ) {
      throw new TypeError(
        "The N3 implementation must provide a writable RDF/JS quad stream",
      );
    }

    const prefixes = Object.create(null);
    const blankNodes =
      !nativeParser && normalizedConfiguration.maxBlankNodes !== Infinity
        ? new Set()
        : undefined;
    let emittedQuads = 0;
    let adapterFailure;
    let aborted = false;
    let writerFinishing = false;
    let parserEnded = false;
    const streamAbort = streamed ? new AbortController() : undefined;
    const closeError = () =>
      adapterFailure !== undefined
        ? adapterFailure
        : (parser.errored ??
          new OWLAPIError(
            `The ${this.#syntaxName} parser closed before parsing completed`,
            "ERR_STREAM_PREMATURE_CLOSE",
          ));
    const checkWriter = () => {
      if (adapterFailure !== undefined) throw adapterFailure;
      if (parser.destroyed || parserEnded) {
        adapterFailure = closeError();
        throw adapterFailure;
      }
    };
    const forceDefaultGraph = this.#mediaType === N_TRIPLES_MEDIA_TYPE;
    const completion = new Promise((resolve, reject) => {
      parser.on("data", (quad) => {
        if (adapterFailure !== undefined) {
          return;
        }
        try {
          emittedQuads += 1;
          execution.checkQuad(emittedQuads);
          if (emittedQuads > normalizedConfiguration.maxQuads) {
            resourceLimit(
              `The ${this.#syntaxName} quad limit was exceeded`,
              "maxQuads",
              normalizedConfiguration.maxQuads,
              emittedQuads,
            );
          }
          // The default implementation already creates terms with this factory.
          // RDF/JS terms are immutable; retain native nodes while still copying
          // quads, normalizing literals recursively and admitting term kinds.
          // Injected implementations keep the complete copying boundary.
          let normalizedQuad = canonicalQuad(
            quad,
            this.#syntaxName,
            nativeParser,
            forceDefaultGraph,
          );
          if (
            forceDefaultGraph &&
            normalizedQuad.graph.termType !== "DefaultGraph"
          ) {
            // N-Triples is an RDF graph syntax: dependency-specific stream
            // behavior must not introduce dataset membership at this seam.
            normalizedQuad = rdfDataFactory.quad(
              normalizedQuad.subject,
              normalizedQuad.predicate,
              normalizedQuad.object,
            );
          }
          validateTermLength(
            normalizedQuad.subject,
            normalizedConfiguration,
            this.#syntaxName,
            nativeBlankSpelling,
          );
          validateTermLength(
            normalizedQuad.predicate,
            normalizedConfiguration,
            this.#syntaxName,
            nativeBlankSpelling,
          );
          validateTermLength(
            normalizedQuad.object,
            normalizedConfiguration,
            this.#syntaxName,
            nativeBlankSpelling,
          );
          validateTermLength(
            normalizedQuad.graph,
            normalizedConfiguration,
            this.#syntaxName,
            nativeBlankSpelling,
          );
          if (blankNodes) {
            blankNodeKeys(normalizedQuad.subject, blankNodes);
            blankNodeKeys(normalizedQuad.predicate, blankNodes);
            blankNodeKeys(normalizedQuad.object, blankNodes);
            blankNodeKeys(normalizedQuad.graph, blankNodes);
            if (blankNodes.size > normalizedConfiguration.maxBlankNodes)
              resourceLimit(
                `The ${this.#syntaxName} blank-node limit was exceeded`,
                "maxBlankNodes",
                normalizedConfiguration.maxBlankNodes,
                blankNodes.size,
              );
          }
          dataset.add(normalizedQuad, quad);
        } catch (error) {
          adapterFailure = error;
          parser.destroy(error);
        }
      });
      parser.on("prefix", (prefix, iri) => {
        // Prefixes are document metadata only for formats that can declare
        // them. The line formats must remain prefix-free even if a replacement
        // implementation emits an unexpected stream event.
        if (
          this.#mediaType === TURTLE_MEDIA_TYPE ||
          this.#mediaType === TRIG_MEDIA_TYPE
        ) {
          prefixes[prefix] = iri.value;
        }
      });
      parser.once("error", (cause) => {
        if (adapterFailure === undefined) adapterFailure = cause;
        streamAbort?.abort(cause);
        reject(cause);
      });
      const onClose = () => {
        if (writerFinishing && parserEnded) return;
        if (adapterFailure === undefined) adapterFailure = closeError();
        streamAbort?.abort(adapterFailure);
        reject(adapterFailure);
      };
      parser.once("end", () => {
        parserEnded = true;
        if (writerFinishing) resolve();
        else onClose();
      });
      parser.once("close", onClose);
    });
    completion.catch(() => {});

    const signal = normalizedConfiguration.signal;
    let timeoutId;
    const scheduleWatchdog = () => {
      const delay = Math.min(
        execution.remainingTimeoutMs(),
        MAX_TIMER_DELAY_MS,
      );
      timeoutId = globalThis.setTimeout(() => {
        if (adapterFailure !== undefined) {
          return;
        }
        if (execution.remainingTimeoutMs() > 0) {
          scheduleWatchdog();
          return;
        }
        adapterFailure = execution.timeoutError();
        streamAbort?.abort(adapterFailure);
        parser.destroy(adapterFailure);
      }, delay);
    };
    if (normalizedConfiguration.timeoutMs !== Infinity) scheduleWatchdog();
    const onAbort = () => {
      if (adapterFailure === undefined) {
        adapterFailure = abortError(signal, this.#syntaxName);
        aborted = true;
        streamAbort?.abort(adapterFailure);
        parser.destroy(
          adapterFailure instanceof Error
            ? adapterFailure
            : new DOMException("The RDF parser was aborted", "AbortError"),
        );
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    let callingParser = false;
    try {
      execution.check();
      const input = streamed
        ? decodeStreamText(source, normalizedConfiguration, streamAbort.signal)
        : chunksOf(sourceText, this.#chunkSize);
      for await (const chunk of input) {
        try {
          checkWriter();
          execution.check();
          callingParser = true;
          const acceptsMore = parser.write(chunk);
          callingParser = false;
          checkWriter();
          if (!acceptsMore) {
            await waitForDrain(parser, closeError);
            checkWriter();
          }
          const yieldRequest = execution.cooperate();
          if (yieldRequest) await yieldRequest;
        } catch (failure) {
          streamAbort?.abort(failure);
          throw failure;
        }
      }
      checkWriter();
      writerFinishing = true;
      callingParser = true;
      parser.end();
      callingParser = false;
      await completion;
      execution.check();
      dataset.seal();
      recordSourceStatementCount(
        dataset,
        emittedQuads,
        dataset.capturesJavaOccurrences ? this.#mediaType : undefined,
      );
      return Object.freeze({
        dataset,
        ...(nativeParser &&
          parser.documentBaseIRI !== undefined && {
            baseIRI: parser.documentBaseIRI,
          }),
        prefixes: Object.freeze({ ...prefixes }),
      });
    } catch (cause) {
      const failure = adapterFailure === undefined ? cause : adapterFailure;
      const cancelled = aborted;
      if (!parser.destroyed) {
        parser.destroy();
      }
      if (cancelled || (adapterFailure === undefined && !callingParser))
        throw failure;
      throw normalizeParserFailure(
        failure,
        normalizedConfiguration,
        this.#syntaxName,
      );
    } finally {
      streamAbort?.abort();
      globalThis.clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}

export const createTurtleSyntaxAdapter = (options = {}) =>
  new N3SyntaxAdapter({
    ...options,
    mediaType: TURTLE_MEDIA_TYPE,
    syntaxName: "Turtle",
  });

export const createNTriplesSyntaxAdapter = (options = {}) =>
  new N3SyntaxAdapter({
    ...options,
    mediaType: N_TRIPLES_MEDIA_TYPE,
    syntaxName: "N-Triples",
  });

export const createNQuadsSyntaxAdapter = (options = {}) =>
  new N3SyntaxAdapter({
    ...options,
    mediaType: N_QUADS_MEDIA_TYPE,
    syntaxName: "N-Quads",
  });

export const createTriGSyntaxAdapter = (options = {}) =>
  new N3SyntaxAdapter({
    ...options,
    mediaType: TRIG_MEDIA_TYPE,
    syntaxName: "TriG",
  });
