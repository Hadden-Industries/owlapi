import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { comparisonSyntaxes } from "./comparison-fixtures.mjs";
import {
  createFunctionalWitnessWriter,
  observeAnnotationWitness,
  requestedWitnessLimit,
} from "./comparison-functional-witness.mjs";
import {
  comparisonStageFailure as failure,
  publishComparisonChunks,
  publishComparisonFile,
  publishComparisonJson,
  sha256,
} from "./comparison-evidence.mjs";
import { loadStrictFirst, prepareComparisonLoad } from "./comparison-load.mjs";
import { loadPublicApi } from "./comparison-subject.mjs";
import { performanceWorkerReporter } from "./comparison-performance.mjs";
import { observeConfiguration } from "./comparison-configuration.mjs";
import { observeMutation } from "./comparison-mutation.mjs";
import { observeLoadPublication } from "./comparison-load-publication.mjs";
import { observeStorage } from "./comparison-storage.mjs";
import { observeLiteralConstruction } from "./comparison-literal-construction.mjs";
import { observeQueryBehavior } from "./comparison-query.mjs";
import { observeParserBehavior } from "./comparison-parser-behavior.mjs";
import { observeProfileIdentity } from "./comparison-profile-identity.mjs";
import { observeLocalityBehavior } from "./comparison-locality.mjs";
import { observeXmlProvider } from "./comparison-xml-provider.mjs";
import {
  observeJsonLdContextProvider,
  observeJsonLdFirstStructure,
} from "./comparison-jsonld.mjs";
import { observeTransport } from "./comparison-transport.mjs";

import { observeScopedRules } from "./comparison-scoped-swrl.mjs";

const iriValue = (iri) => iri?.value ?? null;
const ontologyIdentity = (ontology) => ({
  ontologyIRI: iriValue(ontology.getOntologyID().ontologyIRI),
  versionIRI: iriValue(ontology.getOntologyID().versionIRI),
});

async function storeModel(
  api,
  writer,
  ontology,
  format,
  name,
  directory,
  streamed = false,
) {
  if (streamed && typeof api.StreamDocumentTarget === "function") {
    let artifact;
    const target = new api.StreamDocumentTarget(async (chunks) => {
      artifact = await publishComparisonChunks(directory, name, chunks);
    });
    try {
      await writer.saveOntology(
        ontology,
        api.OWLDocumentFormats[format],
        target,
      );
      return { status: "completed", artifact };
    } catch (error) {
      return failure("save", error);
    }
  }
  const target = new api.StringDocumentTarget();
  try {
    await writer.saveOntology(ontology, api.OWLDocumentFormats[format], target);
  } catch (error) {
    const prefix = target.toString();
    return {
      ...failure("save", error),
      ...(prefix.length
        ? {
            prefix: await publishComparisonFile(
              directory,
              name + ".failed-prefix",
              prefix,
            ),
          }
        : {}),
    };
  }
  return {
    status: "completed",
    artifact: await publishComparisonFile(directory, name, target.toString()),
  };
}

async function recordSourceModels(
  api,
  manager,
  loaded,
  result,
  request,
  directory,
) {
  result.documentModels = [];
  for (const [index, { ontology, context }] of loaded.documents.entries()) {
    const model = await storeModel(
      api,
      manager,
      ontology,
      "FUNCTIONAL",
      `js-direct-${index}.ofn`,
      directory,
    );
    const documentModel = {
      documentIRI: iriValue(context.documentIRI),
      ...model,
    };
    result.documentModels.push(documentModel);
    await publishComparisonJson(directory, `js-direct-${index}.json`, {
      schemaVersion: 1,
      caseId: request.caseId,
      executionId: request.executionId,
      stage: "direct-functional-write",
      ...documentModel,
    });
  }
}

async function roundTripClosure(
  api,
  manager,
  loaded,
  result,
  request,
  directory,
  parameters,
) {
  await recordSourceModels(api, manager, loaded, result, request, directory);
  const mergerManager = api.OWLManager.createOWLOntologyManager(parameters);
  let merged;
  try {
    merged = new api.OWLOntologyMerger(
      new api.OWLOntologyImportsClosureSetProvider(manager, loaded.ontology),
      false,
    ).createMergedOntology(mergerManager);
    mergerManager.applyChange(
      new api.SetOntologyID(merged, loaded.ontology.getOntologyID()),
    );
    for (const annotation of loaded.ontology.getAnnotations()) {
      mergerManager.applyChange(
        new api.AddOntologyAnnotation(merged, annotation),
      );
    }
    result.merge = {
      status: "completed",
      identity: ontologyIdentity(merged),
      axioms: merged.getAxiomCount(),
    };
  } catch (error) {
    result.merge = failure("merge", error);
    return;
  }

  result.functional = await storeModel(
    api,
    mergerManager,
    merged,
    "FUNCTIONAL",
    "js-model.ofn",
    directory,
  );
  result.rdfXmlWrite = await storeModel(
    api,
    mergerManager,
    merged,
    "RDF_XML",
    "js-closure.rdf",
    directory,
  );
  if (result.functional.status === "completed") {
    result.functionalReload = await reloadClosure(
      api,
      directory,
      request,
      parameters,
      "FUNCTIONAL",
      result.functional.artifact.name,
      "js-functional-reloaded.ofn",
    );
  }
  if (result.rdfXmlWrite.status === "completed") {
    result.rdfXmlReload = await reloadClosure(
      api,
      directory,
      request,
      parameters,
      "RDF_XML",
      result.rdfXmlWrite.artifact.name,
      "js-rdfxml-reloaded.ofn",
    );
  }
}

async function reloadClosure(
  api,
  directory,
  request,
  parameters,
  format,
  name,
  output,
) {
  const settings = {
    ...parameters,
    collectWarnings: true,
    parsingMode:
      parameters.behaviorProfileId === "normative-v1"
        ? "strict"
        : parameters.parsingMode,
    remoteImports: false,
    remoteJsonLdContexts: false,
  };
  let importAttempts = 0;
  try {
    const reloader = api.OWLManager.createOWLOntologyManager({
      ...settings,
      documentLoader: {
        load() {
          importAttempts++;
          throw new Error("A merged document cannot load imports");
        },
      },
    });
    const source = new api.StringDocumentSource(
      await readFile(join(directory, name), "utf8"),
      {
        documentIRI: api.IRI.create(request.document.documentIRI),
        format: api.OWLDocumentFormats[format],
      },
    );
    const graph = await reloader.loadOntologyGraphFromOntologyDocument(
      source,
      new api.OWLOntologyLoaderConfiguration(settings),
    );
    const diagnostics = graph.documents.flatMap(
      ({ context }) => context.diagnostics ?? [],
    );
    if (
      importAttempts ||
      graph.ontology.getImportsDeclarations().size ||
      graph.importsClosure.length !== 1
    ) {
      throw new Error(`Merged ${format} reload retained imports`);
    }
    const functional = await storeModel(
      api,
      reloader,
      graph.ontology,
      "FUNCTIONAL",
      output,
      directory,
    );
    return {
      status: functional.status,
      parsingMode: settings.parsingMode,
      importAttempts,
      diagnostics,
      identity: ontologyIdentity(graph.ontology),
      axioms: graph.ontology.getAxiomCount(),
      functional,
    };
  } catch (error) {
    return failure(
      format === "RDF_XML" ? "rdfxml-reload" : "functional-reload",
      error,
    );
  }
}

async function captureLiveAllocations(directory, sampleId) {
  // The process-exit profile may observe a collected model. Capture this
  // sample at public load completion, before inspecting or copying its data.
  const { Session } = await import("node:inspector/promises");
  const session = new Session();
  session.connect();
  try {
    const { profile } = await session.post("HeapProfiler.getSamplingProfile");
    return await publishComparisonJson(
      directory,
      sampleId + "-load.heapprofile",
      profile,
    );
  } finally {
    session.disconnect();
  }
}

function requestedDocumentLimits(request, configuration) {
  return Object.fromEntries(
    ["maxInputBytes", "maxExpandedXmlBytes"]
      .filter((key) => Object.hasOwn(request.loaderOptions ?? {}, key))
      .map((key) => [key, configuration[key]]),
  );
}

async function sampleLoad(
  request,
  { loadTimed, configuration, networkRequests, sourceClock },
  directory,
) {
  const { caseId, performance: protocol } = request;
  const { emit, checkpoint } = performanceWorkerReporter({
    caseId,
    executionId: request.executionId,
    sampleId: protocol.sampleId,
  });
  const cold = protocol.mode === "cold";
  const warmups = cold ? 0 : protocol.warmups;
  const repetitions = cold ? 1 : protocol.repetitions;
  const wallNanos = [];
  const refusalNanos = [];
  const sourceToLoadNanos = [];
  const sourceToLoadRefusalNanos = [];
  const clockObservation = sourceClock && {
    clock: "source-through-load",
    clockSource: "process.hrtime.bigint",
    sourceTransport: sourceClock.transport,
    sourceToLoadNanos,
    sourceToLoadRefusalNanos,
  };
  const limits = requestedDocumentLimits(request, configuration);
  const recordedLimits = Object.keys(limits).length
    ? { documentLimits: limits }
    : {};
  let refusal;
  const loadSequences = request.scenario === "strict-first" ? [] : undefined;
  let ontology;
  let closureManager;
  let sourceTransport;
  let allocationProfile;
  try {
    for (let index = 0; index < warmups + repetitions; index++) {
      ontology = null;
      const sample = await loadTimed({
        checkpoint: cold ? checkpoint : undefined,
        loadSequences: index >= warmups ? loadSequences : undefined,
      });
      sourceTransport = sample.sourceTransport;
      if (sample.failed) {
        if (index >= warmups) {
          const outcome = failure(sample.phase, sample.error);
          if (
            refusal &&
            (refusal.category !== outcome.category ||
              refusal.phase !== outcome.phase)
          )
            throw new Error("Public load returned inconsistent refusals", {
              cause: sample.error,
            });
          refusal = outcome;
          if (sample.wallNanos !== undefined)
            refusalNanos.push(sample.wallNanos);
          if (sourceClock)
            sourceToLoadRefusalNanos.push(sample.sourceToLoadNanos);
        }
        continue;
      }
      ontology = sample.ontology;
      if (protocol.loadOnly && request.isolatedClosure)
        closureManager = sample.manager;
      if (protocol.allocationProfile)
        allocationProfile = await captureLiveAllocations(
          directory,
          protocol.sampleId,
        );
      if (index >= warmups) {
        wallNanos.push(sample.wallNanos);
        if (sourceClock) sourceToLoadNanos.push(sample.sourceToLoadNanos);
      }
    }
    if (refusal) {
      emit({
        kind: "sample",
        ...refusal,
        ...recordedLimits,
        wallNanos,
        refusalNanos,
        ...(clockObservation || { sourceTransport }),
        networkAttempts: networkRequests.length,
      });
      return;
    }
    const witness = protocol.loadOnly && {
      identity: ontologyIdentity(ontology),
      axioms: ontology.getAxiomCount(),
      ontologyAnnotations: ontology.getAnnotations().size,
      imports: [...ontology.getImportsDeclarations()]
        .map(({ iri }) => iriValue(iri))
        .sort(),
    };
    if (protocol.materializeAxioms) {
      const materialized = ontology.getAxioms();
      await checkpoint("materialized");
      if (materialized.size !== witness.axioms)
        throw new Error("Materialized axiom set differs from the direct count");
    }
    if (closureManager)
      witness.closure = Array.from(
        closureManager.getImportsClosure(ontology),
        ontologyIdentity,
      );
    emit({
      kind: "sample",
      status: "completed",
      wallNanos,
      axioms: ontology.getAxiomCount(),
      networkAttempts: networkRequests.length,
      ...recordedLimits,
      ...(witness ? { witness } : {}),
      ...(clockObservation || { sourceTransport }),
      ...(allocationProfile ? { allocationProfile } : {}),
      ...(loadSequences ? { loadSequences } : {}),
    });
  } catch (error) {
    emit({
      kind: "sample",
      ...failure("public-load", error),
      ...recordedLimits,
      wallNanos,
      ...clockObservation,
      ...(loadSequences ? { loadSequences } : {}),
    });
  }
}

async function observeLargeLiteral(api, request) {
  const options = { behaviorProfileId: request.behaviorProfileId };
  const manager = api.OWLManager.createOWLOntologyManager(options);
  const normative = api.OWLManager.createOWLOntologyManager();
  const recipe = request.literal;
  const id = manager
    .getOWLDataFactory()
    .getOWLOntologyID(api.IRI.create(recipe.ontologyIRI));
  const present = () => Boolean(normative.getOntology(id));
  const before = present();
  const format =
    api.OWLDocumentFormats[comparisonSyntaxes[recipe.syntax].format];
  const observation = {
    caseId: request.caseId,
    schemaVersion: 1,
    operation: request.scenario,
    effectiveSettings: {
      ...options,
      parsingMode: request.parsingMode,
      defaultBehaviorProfileId: normative.getBehaviorProfileId(),
    },
    networkRequests: [],
  };
  globalThis.fetch = async (input) => {
    observation.networkRequests.push(String(input));
    throw new Error("Comparison workers run offline");
  };
  let phase = "construct";
  try {
    const factory = manager.getOWLDataFactory();
    const subject = api.IRI.create(recipe.subjectIRI);
    const ontology = manager.createOntology(id);
    manager.addAxiom(
      ontology,
      factory.getOWLAnnotationAssertionAxiom(
        factory.getRDFSLabel(),
        subject,
        factory.getOWLLiteral(recipe.character.repeat(recipe.length)),
      ),
    );
    phase = "save";
    const target = new api.StringDocumentTarget();
    await manager.saveOntology(ontology, format, target);
    const saved = target.toString();
    const source = new api.StringDocumentSource(saved, { format });
    phase = "compatible-reload";
    const reloaded =
      await api.OWLManager.createOWLOntologyManager(
        options,
      ).loadOntologyFromOntologyDocument(source);
    const literal = [...reloaded.getAxioms()][0]?.value?.lexicalForm;
    if (typeof literal !== "string")
      throw new Error("Reload did not preserve the assertion literal");
    phase = "normative-reload";
    let refusal;
    try {
      await normative.loadOntologyFromOntologyDocument(source);
      refusal = { status: "completed" };
    } catch (error) {
      refusal = failure(phase, error);
    }
    observation.literal = {
      documentBytes: Buffer.byteLength(saved),
      documentSha256: sha256(saved),
      reloadedLength: literal.length,
      literalSha256: sha256(literal),
      normative: {
        ...refusal,
        ontologyPresentBefore: before,
        ontologyPresentAfter: present(),
      },
    };
    observation.load = { status: "completed" };
  } catch (error) {
    observation.load = failure(phase, error);
  }
  return observation;
}

function observeManchesterLiteral(api, request) {
  const { ManchesterOWLSyntaxOWLObjectRendererImpl: Renderer } = api;
  const options = { behaviorProfileId: request.behaviorProfileId };
  const observation = {
    caseId: request.caseId,
    schemaVersion: 1,
    operation: request.scenario,
    effectiveSettings: {},
    networkRequests: [],
  };
  globalThis.fetch = async (input) => {
    observation.networkRequests.push(String(input));
    throw new Error("Comparison workers run offline");
  };
  let phase = "construct";
  try {
    const factory =
      api.OWLManager.createOWLOntologyManager(options).getOWLDataFactory();
    const { character, length } = request.literal;
    const literal = factory.getOWLLiteral(character.repeat(length));
    const renderer = new Renderer(options);
    const normative = new Renderer();
    observation.effectiveSettings = {
      behaviorProfileId: renderer.getBehaviorProfileId(),
      defaultBehaviorProfileId: normative.getBehaviorProfileId(),
    };
    phase = "render";
    const rendered = renderer.render(literal);
    let refusal;
    try {
      normative.render(literal);
      refusal = { status: "completed" };
    } catch (error) {
      refusal = failure("normative-render", error);
    }
    observation.literal = {
      lexicalLength: literal.lexicalForm.length,
      literalSha256: sha256(literal.lexicalForm),
      renderedBytes: Buffer.byteLength(rendered),
      renderedSha256: sha256(rendered),
      normative: refusal,
    };
    observation.load = { status: "completed" };
  } catch (error) {
    observation.load = failure(phase, error);
  }
  return observation;
}

async function observe(request, directory, protection, sampleBenchmarkMemory) {
  if (request.scenario === "api-benchmarks") {
    await sampleBenchmarkMemory({
      ...request,
      resolveImport: protection?.resolveImport,
    });
    return null;
  }
  const includeManchesterRenderer =
    request.scenario === "large-literal-rendering";
  const api = await loadPublicApi({
    ...request,
    resolveImport: protection?.resolveImport,
    includeManchesterRenderer,
    includeSearch: Boolean(request.queryBehavior),
    includeLocality: Boolean(request.localityBehavior),
    includeNodeTransport: Boolean(request.transport),
  });
  const publicObservers = {
    configuration: observeConfiguration,
    mutation: observeMutation,
    loadPublication: observeLoadPublication,
    storage: observeStorage,
    literalConstruction: observeLiteralConstruction,
    queryBehavior: observeQueryBehavior,
    parserBehavior: observeParserBehavior,
    profileIdentity: observeProfileIdentity,
    localityBehavior: observeLocalityBehavior,
    xmlProvider: observeXmlProvider,
    jsonLdFirstStructure: observeJsonLdFirstStructure,
    jsonLdContextProvider: observeJsonLdContextProvider,
    transport: observeTransport,
  };
  const publicOperation = Object.keys(publicObservers).find(
    (key) => request[key],
  );
  if (publicOperation) {
    if (protection) throw Error("Unexpected controlled operation");
    const networkRequests = [];
    globalThis.fetch = async (input) => {
      networkRequests.push(String(input));
      throw new Error("Comparison workers run offline");
    };
    return {
      ...(await publicObservers[publicOperation](api, request, directory)),
      networkRequests,
    };
  }
  if (includeManchesterRenderer) return observeManchesterLiteral(api, request);
  if (request.literal) return observeLargeLiteral(api, request);
  const prepared = prepareComparisonLoad(
    api,
    request,
    directory,
    protection?.attempts,
  );
  if (request.performance) {
    await sampleLoad(request, prepared, directory);
    return null;
  }
  const {
    configuration,
    createManager,
    importRequests,
    networkRequests,
    loadMemory,
    measureLoadPhase,
    openDocument,
    parameters,
    usesByteStream,
  } = prepared;
  let manager = createManager();
  const result = {
    caseId: request.caseId,
    schemaVersion: 1,
    operation: "loadOntologyGraphFromOntologyDocument",
    effectiveSettings: {
      behaviorProfileId: manager.getBehaviorProfileId(),
      parsingMode: configuration.parsingMode,
      defaultBehaviorProfileId:
        api.OWLManager.createOWLOntologyManager().getBehaviorProfileId(),
      remoteImports: configuration.remoteImports,
      remoteJsonLdContexts: configuration.remoteJsonLdContexts,
      ...requestedDocumentLimits(request, configuration),
      documentIRI: request.document.documentIRI,
      syntax: request.document.syntax,
    },
    importRequests,
    networkRequests,
  };
  let loaded;
  if (loadMemory) result.loadMemory = loadMemory;
  try {
    measureLoadPhase("before-load");
    const source = await openDocument(request.document);
    if (request.scenario === "strict-first") {
      result.loadAttempts = [];
      const retry = loadStrictFirst({
        manager,
        createManager,
        configuration,
        load: (active, config) =>
          active.loadOntologyGraphFromOntologyDocument(source, config),
        attempts: result.loadAttempts,
      });
      // The attempt sequence can release the rejected manager before retrying.
      manager = undefined;
      ({ manager, value: loaded } = await retry);
    } else {
      loaded = await manager.loadOntologyGraphFromOntologyDocument(
        source,
        configuration,
      );
    }
  } catch (error) {
    measureLoadPhase("load-failed");
    result.load = failure("load", error);
    if (
      error?.code === "ONTOLOGY_STATE_INVALID" &&
      error.reason === "RDF_HEADER_ID_COLLISION" &&
      Array.isArray(error.ontologyIDs)
    ) {
      result.load.collisionIdentities = error.ontologyIDs.map((id) => ({
        ontologyIRI: iriValue(id.ontologyIRI),
        versionIRI: iriValue(id.versionIRI),
      }));
    }
    await publishComparisonJson(directory, "js-source-load.json", result);
    return result;
  }
  measureLoadPhase("load-completed");
  const { ontology, documents, importsClosure } = loaded;
  result.load = {
    status: "completed",
    identity: ontologyIdentity(ontology),
    axioms: ontology.getAxiomCount(),
    ontologyAnnotations: ontology.getAnnotations().size,
    imports: [...ontology.getImportsDeclarations()]
      .map(({ iri }) => iriValue(iri))
      .sort(),
    closure: [...importsClosure].map(ontologyIdentity),
    diagnostics: documents.map(({ context }) => ({
      documentIRI: iriValue(context.documentIRI),
      diagnostics: JSON.parse(JSON.stringify(context.diagnostics ?? [])),
    })),
    witnesses: request.observeScopedRules
      ? { scopedRules: observeScopedRules(ontology, request.document.sha256) }
      : observeAnnotationWitness(ontology, request),
  };
  await publishComparisonJson(directory, "js-source-load.json", result);
  if (request.compareStructure && request.scenario === "closure-roundtrip") {
    await roundTripClosure(
      api,
      manager,
      loaded,
      result,
      request,
      directory,
      parameters,
    );
  } else if (request.compareStructure) {
    if (request.compareLoadedDocuments && result.load.imports.length) {
      await recordSourceModels(
        api,
        manager,
        loaded,
        result,
        request,
        directory,
      );
    }
    const limit = requestedWitnessLimit(request);
    let writer = manager;
    if (limit !== undefined) {
      writer = await createFunctionalWitnessWriter(
        request.packageDirectory,
        manager,
        limit,
      );
      if (writer.maxOutputBytes !== limit)
        throw Error(
          "The Functional witness writer did not use the corpus allowance",
        );
    }
    result.functional = await storeModel(
      api,
      writer,
      ontology,
      "FUNCTIONAL",
      "js-model.ofn",
      directory,
      usesByteStream(request.document),
    );
    if (limit !== undefined)
      result.functional.maxOutputBytes = writer.maxOutputBytes;
  }
  return result;
}

// Direct correctness launches retain their two-argument entry.
if (import.meta.main) await run();

export async function run(resolveImport, consumerURL) {
  const args = process.argv.slice(2);
  const [requestPath, resultPath] = args.slice(-2);
  const request = JSON.parse(await readFile(requestPath, "utf8"));
  const { executionId, caseId } = request;
  if (![executionId, caseId].every((value) => /^[0-9a-f]{64}$/u.test(value)))
    throw new Error("Invalid comparison execution or case identity");
  // Load trusted harness code before restricting subsequent imports.
  const sampleBenchmarkMemory =
    request.scenario === "api-benchmarks"
      ? (await import("../benchmark-owlapi-java-parity.mjs"))
          .sampleBenchmarkMemory
      : undefined;
  let protection;
  if (args.length !== 2 || resolveImport) {
    if (args.length !== 3) throw Error("Invalid comparison worker binding");
    const { protectComparisonJs } = await import("./comparison-js-worker.mjs");
    const binding = JSON.parse(args[0]);
    const setup =
      binding.v8Profile &&
      (await import("./profiling/js-stages.mjs")).installProfile;
    protection = await protectComparisonJs(
      binding,
      requestPath,
      request,
      resolveImport,
      consumerURL,
    );
    if (setup)
      await setup(request, binding.v8Profile, protection.resolveImport);
  }
  const result = await observe(
    request,
    dirname(resultPath),
    protection,
    sampleBenchmarkMemory,
  );
  if (result !== null) {
    const artifact = await publishComparisonJson(
      dirname(resultPath),
      basename(resultPath),
      { ...result, executionId },
    );
    process.stdout.write(
      JSON.stringify({
        schemaVersion: 1,
        caseId,
        executionId,
        stage: "js-load",
        byteLength: artifact.byteLength,
        sha256: artifact.sha256,
      }) + "\n",
    );
  }
}
