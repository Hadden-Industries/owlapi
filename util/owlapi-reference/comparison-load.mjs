/** Offline JavaScript ontology loading shared by comparison and measurement workers. */
import { constants as bufferLimits } from "node:buffer";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { comparisonSyntaxes } from "./comparison-fixtures.mjs";
import {
  comparisonStageFailure as failure,
  isRetryableStrictRefusal,
  publishComparisonJson,
  sha256,
} from "./comparison-evidence.mjs";

/** Preserve the package receiver and the parser's one-argument default load.
 * Callers own setup, configuration, admission and the timing boundary. */
export function loadPreparedDocument(manager, source, ...options) {
  return manager.loadOntologyFromOntologyDocument(source, ...options);
}

const managerProfileErrors = new WeakSet();

// Reflect.construct validates newTarget. The trap skips allocation through
// its prototype, so admission runs neither package code nor prototype getters.
const constructorProbe = new Proxy(Object, { construct: () => ({}) });

/** Recognize only our own manager check, never a package error with matching text. */
export function isManagerProfileMismatch(error) {
  return managerProfileErrors.has(error);
}

/** Record strict and any compatible attempt, propagating terminal failures.
 * The manager returned with the loaded value owns the successful ontology. */
export async function loadStrictFirst({
  manager,
  createManager,
  configuration,
  load,
  attempts,
}) {
  try {
    const value = await load(manager, configuration.withParsingMode("strict"));
    attempts.push({ parsingMode: "strict", status: "completed" });
    return { manager, value };
  } catch (error) {
    const refusal = failure("load", error);
    attempts.push({ parsingMode: "strict", ...refusal });
    if (!isRetryableStrictRefusal(refusal)) throw error;
  }

  // A rejected load can have staged bindings. The downstream retry starts
  // with a fresh manager and reuses the exact document source.
  manager = createManager();
  try {
    const value = await load(manager, configuration);
    attempts.push({ parsingMode: "compatible", status: "completed" });
    return { manager, value };
  } catch (error) {
    attempts.push({ parsingMode: "compatible", ...failure("load", error) });
    throw error;
  }
}

/** Reject negative or imprecise durations before recording a reading. */
function exactNanos(end, start) {
  const elapsed = Number(end - start);
  if (!Number.isSafeInteger(elapsed) || elapsed < 0)
    throw new Error("Worker duration exceeds the exact nanosecond range");
  return elapsed;
}

/** Block fetch for this worker's lifetime. Measurements record only a token. */
export function installOfflineFetch(describe = String) {
  const networkRequests = [];
  globalThis.fetch = async (input) => {
    networkRequests.push(describe(input));
    throw new Error("Comparison workers run offline");
  };
  return networkRequests;
}

// Only the async admission path can supply this capability. No file-backed
// source is available to an in-memory operation, even for nested imports.
const admittedText = Symbol("admittedText");

export async function prepareInMemoryComparisonLoad(
  api,
  request,
  networkRequests,
) {
  if (
    request.sourceTransport !== "in-memory-string" ||
    request.performance?.clock !== "in-memory" ||
    request.performance.measurement !== true ||
    request.scenario === "strict-first"
  )
    throw Error("Expected an in-memory measurement request");

  const texts = new Map();
  const documents = new Map();
  const aliases = new Map();
  for (const entry of [request.document, ...request.imports]) {
    const { path, sha256: pin, byteLength, documentIRI, syntax } = entry;
    const previous = documents.get(documentIRI);
    if (previous && (previous.sha256 !== pin || previous.syntax !== syntax))
      throw Error("Conflicting in-memory documents");
    documents.set(documentIRI, entry);
    if (entry !== request.document) {
      const prior = aliases.get(entry.ontologyIRI);
      if (prior && prior !== documentIRI)
        throw Error("Conflicting in-memory mappings");
      aliases.set(entry.ontologyIRI, documentIRI);
    }
    const cached = texts.get(path);
    if (cached) {
      if (cached.pin !== pin || cached.byteLength !== byteLength)
        throw Error("Conflicting in-memory pins");
      continue;
    }
    const bytes = await readFile(path);
    if (!byteLength || bytes.length !== byteLength || sha256(bytes) !== pin)
      throw Error("In-memory document differs from its pin");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    texts.set(path, { pin, byteLength, text });
  }
  const sources = new Map();
  for (const entry of [request.document, ...request.imports])
    sources.set(entry, texts.get(entry.path).text);
  return prepareComparisonLoad(
    api,
    { ...request, [admittedText]: sources },
    undefined,
    networkRequests,
  );
}

/** Prepare one worker's pinned documents, configuration and fresh-manager factory.
 * Reuse the log from installOfflineFetch or install the guard here. Use one request per
 * worker and load sequentially. Untimed stream evidence requires a directory.
 * Incompatible profiles and unavailable requested transports throw. */
export function prepareComparisonLoad(
  api,
  request,
  directory,
  networkRequests = installOfflineFetch(),
) {
  const memory = request[admittedText];
  if (
    !memory &&
    (request.sourceTransport === "in-memory-string" ||
      request.performance?.clock === "in-memory")
  )
    throw Error("In-memory documents require admission");
  const importRequests = [];
  const parameters = {
    behaviorProfileId: request.behaviorProfileId,
    parsingMode: request.parsingMode,
  };
  const definitionByIri = new Map();
  const documentByIri = new Map();
  for (const entry of request.imports) {
    definitionByIri.set(entry.ontologyIRI, entry.documentIRI);
    documentByIri.set(entry.documentIRI, entry);
  }
  const sourceThroughLoad =
    request.performance?.clock === "source-through-load";
  const transport = sourceThroughLoad
    ? ({ "lazy-stream": "stream", "eager-string": "string" }[
        request.sourceTransport
      ] ?? request.sourceTransport)
    : request.sourceTransport;
  const usesByteStream = (document) =>
    !memory &&
    (transport === "stream" ||
      (transport !== "string" &&
        (document.syntax === "rdfxml" ||
          document.syntax === "turtle" ||
          document.byteLength > bufferLimits.MAX_STRING_LENGTH))) &&
    typeof api.StreamDocumentSource === "function";
  const effectiveTransport = (document) =>
    memory
      ? "in-memory-string"
      : usesByteStream(document)
        ? "lazy-stream"
        : "eager-string";
  let acquisitionFailure;
  const recordAcquisitionFailure = (document) => {
    if (sourceThroughLoad)
      acquisitionFailure ??=
        document === request.document
          ? "root-acquisition"
          : "import-acquisition";
  };
  const loadMemory = usesByteStream(request.document) ? [] : null;
  let ingressRecorded = false;
  const measureLoadPhase = (phase) => {
    if (loadMemory) {
      const { rss, heapUsed } = process.memoryUsage();
      loadMemory.push({
        phase,
        rss,
        heapUsed,
        peakRssKiB: process.resourceUsage().maxRSS,
      });
    }
  };
  let eagerSource;
  const openDocument = async (document, evidence) => {
    // A stream source handed to the manager is not evidence of consumption.
    // Reopening one source cannot account for another outstanding source.
    let consumed = false;
    if (evidence) evidence.pending++;
    const acquired = () => {
      if (evidence) {
        if (!consumed) evidence.pending--;
        consumed = true;
        evidence.reads.push(document.documentIRI);
      }
    };
    const { format, mime } = comparisonSyntaxes[document.syntax];
    const formatHint =
      format === null ? undefined : api.OWLDocumentFormats[format];
    if (usesByteStream(document)) {
      return new api.StreamDocumentSource(
        async function* (signal) {
          // Preparation and readback verify the pin outside the timed load.
          const digest = request.performance ? null : createHash("sha256");
          let inputBytes = 0;
          try {
            for await (const bytes of createReadStream(document.path, {
              signal,
            })) {
              inputBytes += bytes.byteLength;
              digest?.update(bytes);
              yield bytes;
            }
          } catch (error) {
            if (!signal?.aborted && error?.code !== "ABORT_ERR")
              recordAcquisitionFailure(document);
            throw error;
          }
          const sha256 = digest?.digest("hex");
          if (
            inputBytes !== document.byteLength ||
            (digest && sha256 !== document.sha256)
          ) {
            recordAcquisitionFailure(document);
            throw new Error(
              "Streamed ontology input no longer matches its pin",
            );
          }
          acquired();
          if (document === request.document && !request.performance) {
            measureLoadPhase("input-consumed");
            if (!ingressRecorded) {
              await publishComparisonJson(directory, "js-stream-ingress.json", {
                caseId: request.caseId,
                executionId: request.executionId,
                inputBytes,
                sha256,
                loadMemory,
              });
              ingressRecorded = true;
            }
          }
        },
        {
          documentIRI: api.IRI.create(document.documentIRI),
          contentType: mime,
          format: formatHint,
        },
      );
    }
    let text;
    try {
      if (memory) {
        text = memory.get(document);
        if (text === undefined) throw Error("Unadmitted in-memory document");
      } else {
        text = new TextDecoder("utf-8", { fatal: true }).decode(
          await readFile(document.path),
        );
      }
    } catch (error) {
      recordAcquisitionFailure(document);
      throw error;
    }
    acquired();
    const Source = eagerSource ?? api.StringDocumentSource;
    return new Source(text, {
      documentIRI: api.IRI.create(document.documentIRI),
      format: formatHint,
      contentType: mime,
    });
  };
  const configuration = new api.OWLOntologyLoaderConfiguration({
    ...parameters,
    ...request.loaderOptions,
  });
  if (
    configuration.getBehaviorProfileId() !== parameters.behaviorProfileId ||
    configuration.parsingMode !== parameters.parsingMode
  ) {
    throw new Error(
      "Comparison loader settings differ from the case definition",
    );
  }
  // Only the standalone measurement policy delegates missing imports to the
  // offline manager. The comparison harness always keeps exact mapping.
  const measurement = request.performance?.measurement === true;
  const standalone =
    measurement &&
    request.imports.length === 0 &&
    request.loaderOptions?.remoteImports === false &&
    request.loaderOptions.missingImportHandling === "diagnostic";
  const createManager = (evidence) => {
    const manager = api.OWLManager.createOWLOntologyManager({
      behaviorProfileId: request.behaviorProfileId,
      ...(!standalone && {
        iriMappers: [
          {
            getDocumentIRI(iri) {
              const documentIRI = definitionByIri.get(iri.value) ?? null;
              const mapping = { ontologyIRI: iri.value, documentIRI };
              if (!memory) importRequests.push(mapping);
              evidence?.mappings.push(mapping);
              if (!documentIRI)
                throw new Error(
                  `No exact comparison import mapping for ${iri.value}`,
                );
              return api.IRI.create(documentIRI);
            },
          },
        ],
        documentLoader: {
          async load(iri) {
            const document = documentByIri.get(iri.value);
            if (!document)
              throw new Error(`Unmapped comparison document: ${iri.value}`);
            return openDocument(document, evidence);
          },
        },
      }),
    });
    if (manager.getBehaviorProfileId() !== parameters.behaviorProfileId) {
      const error = new Error(
        "Comparison manager profile differs from the case definition",
      );
      managerProfileErrors.add(error);
      throw error;
    }
    return manager;
  };
  if (
    sourceThroughLoad &&
    transport === "stream" &&
    !usesByteStream(request.document)
  )
    throw new Error(
      "Installed candidate cannot provide the selected input transport",
    );
  const sourceClock = (sourceThroughLoad || memory) && {
    transport: {
      root: effectiveTransport(request.document),
      imports: request.imports.map((document) => ({
        documentIRI: document.documentIRI,
        transport: effectiveTransport(document),
      })),
    },
  };
  if (
    measurement &&
    sourceClock &&
    (sourceClock.transport.root === "eager-string" ||
      sourceClock.transport.imports.some(
        (entry) => entry.transport === "eager-string",
      ))
  ) {
    eagerSource = api.StringDocumentSource;
    Reflect.construct(constructorProbe, [], eagerSource);
  }
  if (memory) {
    eagerSource = api.StringDocumentSource;
    Reflect.construct(constructorProbe, [], eagerSource);
    return {
      configuration,
      networkRequests,
      sourceClock,
      async loadInMemory() {
        const evidence = { mappings: [], reads: [], pending: 0 };
        const manager = createManager(evidence);
        const source = await openDocument(request.document, evidence);
        const ontology = await loadPreparedDocument(
          manager,
          source,
          configuration,
        );
        return { manager, ontology, evidence };
      },
    };
  }
  const strictFirst = request.scenario === "strict-first";

  /** Run one load with optional asynchronous checkpoints outside the clocks.
   * Return the live manager and ontology, or a phased refusal. Measurement
   * workers also receive fresh acquisition evidence for each call and can
   * request the public graph for their untimed precheck. An eager read
   * failure has no manager duration. Setup, checkpoint, strict-first and
   * manager-only loadOnly errors propagate to the worker's failure handler. */
  async function loadTimed({ checkpoint, loadSequences, graph = false } = {}) {
    if (strictFirst && sourceClock)
      throw new Error("Strict-first retries require their own timing method");
    let sourceTransport;
    let ontology;
    const evidence = measurement
      ? { mappings: [], reads: [], pending: 0 }
      : undefined;
    let loadedGraph;
    let manager = createManager(evidence);
    // Resolve only the selected measurement operation, once per manager.
    // An absent callable starts neither a load nor its sampling window.
    let selectedLoad;
    if (measurement && !strictFirst) {
      selectedLoad = graph
        ? manager.loadOntologyGraphFromOntologyDocument
        : manager.loadOntologyFromOntologyDocument;
      if (typeof selectedLoad !== "function")
        return {
          missing: graph ? "missing-graph-load" : "missing-public-load",
        };
    }
    let document;
    if (!sourceClock) {
      document = await openDocument(request.document);
      sourceTransport =
        typeof document.openBytes === "function" ? "stream" : "string";
      if (
        request.sourceTransport &&
        request.sourceTransport !== "auto" &&
        request.sourceTransport !== sourceTransport
      )
        throw new Error(
          "Installed candidate cannot provide the selected input transport",
        );
    }
    if (checkpoint) await checkpoint("before");
    acquisitionFailure = undefined;
    let start;
    const sourceStart = sourceClock ? process.hrtime.bigint() : undefined;
    try {
      if (sourceClock)
        document = await openDocument(request.document, evidence);
      start = process.hrtime.bigint();
      if (strictFirst) {
        const attempts = [];
        loadSequences?.push(attempts);
        const retry = loadStrictFirst({
          manager,
          createManager,
          configuration,
          load: (active, config) =>
            loadPreparedDocument(active, document, config),
          attempts,
        });
        // The attempt sequence owns the strict manager.
        manager = undefined;
        ({ manager, value: ontology } = await retry);
      } else if (measurement) {
        const value = await Reflect.apply(selectedLoad, manager, [
          document,
          configuration,
        ]);
        if (graph) {
          loadedGraph = value;
          ontology = loadedGraph.ontology;
        } else ontology = value;
      } else {
        ontology = await loadPreparedDocument(manager, document, configuration);
      }
    } catch (error) {
      const end = process.hrtime.bigint();
      if (strictFirst || (request.performance?.loadOnly && !sourceClock))
        throw error;
      if (checkpoint) await checkpoint("after");
      return {
        failed: true,
        error,
        phase:
          acquisitionFailure ??
          (start !== undefined
            ? "public-load"
            : measurement
              ? "source-construction"
              : "root-acquisition"),
        sourceTransport,
        wallNanos: start === undefined ? undefined : exactNanos(end, start),
        sourceToLoadNanos: sourceClock
          ? exactNanos(end, sourceStart)
          : undefined,
      };
    }
    const end = process.hrtime.bigint();
    // The source may keep running during a checkpoint. Only input acquired by
    // the end of this load can corroborate its measured clocks.
    const completedEvidence = evidence && {
      pending: evidence.pending,
      reads: evidence.reads.slice(),
      mappings: evidence.mappings.slice(),
    };
    if (checkpoint) await checkpoint("after");
    // A diagnostic-mode manager can swallow an import read error and return
    // an incomplete graph. The tool still lost its input.
    if (measurement && acquisitionFailure)
      return {
        failed: true,
        phase: acquisitionFailure,
        error: Error("Input acquisition failed"),
        wallNanos: exactNanos(end, start),
        sourceToLoadNanos: exactNanos(end, sourceStart),
      };
    return {
      manager,
      ontology,
      ...(measurement && { evidence: completedEvidence, graph: loadedGraph }),
      sourceTransport,
      wallNanos: exactNanos(end, start),
      sourceToLoadNanos: sourceClock ? exactNanos(end, sourceStart) : undefined,
    };
  }

  return {
    loadTimed,
    configuration,
    createManager,
    importRequests,
    networkRequests,
    loadMemory,
    measureLoadPhase,
    openDocument,
    parameters,
    sourceClock,
    usesByteStream,
  };
}
