import { RDFXMLDocumentFormat } from "../formats/rdfXMLDocumentFormat.js";
import { CooperativeTurn } from "../internal/eventLoopTurn.js";
import { assertDocumentLoaderAuthorization } from "../internal/loading/documentLoaderAuthorization.js";
import { documentAcquisitionScope } from "../internal/loading/operationDeadline.js";
import { abortReason } from "../internal/loading/awaitAbortableOperation.js";
import { copyDocumentFormatState } from "./owlDocumentFormat.js";
import {
  MissingImportError,
  ParserMismatchError,
  ResourceLimitError,
  SecurityPolicyError,
  DocumentLoadError,
  UnloadableImportError,
  UnparsableOntologyException,
  OWLOntologyStateError,
  OWLOntologyStorageError,
  OWLParserError,
  OWLSyntaxError,
  UnsupportedConstructError,
} from "../io/errors.js";
import { StringDocumentSource } from "../io/stringDocumentSource.js";
import {
  bufferedTextDocument,
  documentByteLength,
  normalizeStreamDocumentSource,
  StreamDocumentSource,
} from "../io/streamDocumentSource.js";
import { readDocumentSourceMetadata } from "../io/documentSourceMetadata.js";
import { ManagedOntologyIndex } from "../internal/loading/managedOntologyIndex.js";
import { javaSynonym } from "../internal/mapping/javaRdfVocabulary.js";
import {
  equalRoleEvidence,
  ImportRoleCycle,
} from "../internal/mapping/roleProofIndex.js";
import {
  materializeAxiomIterable,
  requireAxiom,
} from "../internal/model/axiomSemantics.js";
import {
  readOntologyChange,
  validateStructuralChangeTarget,
} from "../internal/model/ontologyChangeRecord.js";
import { RemoveAxiom } from "./removeAxiom.js";
import { AddAxiom } from "./addAxiom.js";
import { ChangeApplied } from "./parameters/index.js";
import { createImmutableDocumentMetadataSnapshot } from "../internal/model/ontologyState.js";
import { readOntologyModel } from "../internal/model/ontologyReadModel.js";
import {
  createSourceStructure,
  publishSourceEvidence,
  readSourceEvidence,
} from "../internal/model/sourceEvidence.js";
import { dlSyntaxParserDescriptor } from "../internal/parsing/dl/descriptor.js";
import { functionalSyntaxParserDescriptor } from "../internal/parsing/functional/descriptor.js";
import { jsonLdParserDescriptor } from "../internal/parsing/jsonld/descriptor.js";
import { krss1ParserDescriptor } from "../internal/parsing/krss1/descriptor.js";
import { krss2ParserDescriptor } from "../internal/parsing/krss2/descriptor.js";
import { manchesterSyntaxParserDescriptor } from "../internal/parsing/manchester/descriptor.js";
import { nQuadsParserDescriptor } from "../internal/parsing/nquads/descriptor.js";
import { nTriplesParserDescriptor } from "../internal/parsing/ntriples/descriptor.js";
import { owlXmlParserDescriptor } from "../internal/parsing/owlxml/descriptor.js";
import { OWLParserRegistry } from "../internal/parsing/parserRegistry.js";
import { streamTextSource } from "../internal/parsing/streamByteReader.js";
import {
  prepareRdfDocument,
  registerOntologyBuildReceiver,
} from "../internal/parsing/rdf/rdfDocumentPreparation.js";
import {
  isOntologyBuildBuffer,
  OntologyBuildBuffer,
} from "../internal/model/ontologyBuildBuffer.js";
import { rdfXmlParserDescriptor } from "../internal/parsing/rdfxml/descriptor.js";
import { triGParserDescriptor } from "../internal/parsing/trig/descriptor.js";
import { turtleParserDescriptor } from "../internal/parsing/turtle/descriptor.js";
import { createDefaultStorerRegistry } from "../internal/storage/storerRegistry.js";
import {
  OWLDataFactory,
  readDataFactoryBehaviorDefinition,
  createSourcePreservingDataFactory,
} from "./owlDataFactory.js";
import { OWLObjectKind } from "./kinds.js";
import { readAddOntologyAnnotationChange } from "./addOntologyAnnotation.js";
import {
  bindManagedOntology,
  createManagerOwnedOWLOntology,
  readOntologySnapshot,
  readOntologyOwner,
} from "./owlOntology.js";
import { OWLOntologyLoaderConfiguration } from "./owlOntologyLoaderConfiguration.js";
import {
  OWLOntologyWriterConfiguration,
  readOntologyWriterConfiguration,
} from "./owlOntologyWriterConfiguration.js";
import { readSetOntologyIDChange } from "./setOntologyID.js";
import {
  IRI,
  isFactoryStructuralObject,
  nativeStructuralMethods,
  OWLStructuralObject,
  StructuralSet,
  usesNativeStructuralKeys,
} from "./structural.js";
import {
  OntologyBehaviorContext,
  usesJavaRdfHandlerOrder,
} from "../internal/behavior/ontologyBehaviorContext.js";
import { javaTraversalEnabled } from "../internal/behavior/javaRdfTraversal.js";

const DIAGNOSTIC_SEVERITIES = new Set(["info", "warning"]);
const SOURCE_LOCATION_FIELDS = ["line", "column", "offset"];
const ANNOTATION_AXIOM_KINDS = new Set([
  OWLObjectKind.ANNOTATION_ASSERTION_AXIOM,
  OWLObjectKind.SUB_ANNOTATION_PROPERTY_AXIOM,
  OWLObjectKind.ANNOTATION_PROPERTY_DOMAIN_AXIOM,
  OWLObjectKind.ANNOTATION_PROPERTY_RANGE_AXIOM,
]);
const REVERSE_CHANGE_KINDS = Object.freeze({
  ADD_AXIOM: "REMOVE_AXIOM",
  REMOVE_AXIOM: "ADD_AXIOM",
  ADD_IMPORT: "REMOVE_IMPORT",
  REMOVE_IMPORT: "ADD_IMPORT",
  ADD_ONTOLOGY_ANNOTATION: "REMOVE_ONTOLOGY_ANNOTATION",
  REMOVE_ONTOLOGY_ANNOTATION: "ADD_ONTOLOGY_ANNOTATION",
});

const reverseChangeDescriptor = (descriptor) =>
  descriptor.kind === "SET_ONTOLOGY_ID"
    ? {
        ...descriptor,
        originalOntologyID: descriptor.newOntologyID,
        newOntologyID: descriptor.originalOntologyID,
      }
    : {
        ...descriptor,
        kind: REVERSE_CHANGE_KINDS[descriptor.kind],
        value: descriptor.value ?? descriptor.annotation,
        annotation: descriptor.annotation ?? descriptor.value,
      };
const byteStreamDescriptors = new Set([
  owlXmlParserDescriptor,
  functionalSyntaxParserDescriptor,
  rdfXmlParserDescriptor,
  nQuadsParserDescriptor,
  nTriplesParserDescriptor,
  triGParserDescriptor,
  turtleParserDescriptor,
]);
const builtinDescriptors = new Set([
  ...byteStreamDescriptors,
  jsonLdParserDescriptor,
  dlSyntaxParserDescriptor,
  krss1ParserDescriptor,
  krss2ParserDescriptor,
  manchesterSyntaxParserDescriptor,
]);

const createUnsupportedOntologyChangeError = (change, index, operation) => {
  const error = new TypeError(
    `changes[${index}] must be a supported ontology change`,
  );
  error.change = change;
  error.index = index;
  error.operation = operation;
  return error;
};

const materializeOntologyChanges = (changes, operation) => {
  if (!changes || typeof changes[Symbol.iterator] !== "function") {
    const error = new TypeError("changes must be iterable");
    error.operation = operation;
    throw error;
  }

  const materializedChanges = [];
  let index = 0;
  for (const change of changes) {
    const structuralChange = readOntologyChange(change);
    if (structuralChange) {
      materializedChanges.push(
        Object.freeze({ change, index, ...structuralChange }),
      );
      index += 1;
      continue;
    }
    const setOntologyID = readSetOntologyIDChange(change);
    if (setOntologyID) {
      materializedChanges.push(
        Object.freeze({
          change,
          index,
          kind: "SET_ONTOLOGY_ID",
          ...setOntologyID,
        }),
      );
      index += 1;
      continue;
    }
    const addOntologyAnnotation = readAddOntologyAnnotationChange(change);
    if (addOntologyAnnotation) {
      materializedChanges.push(
        Object.freeze({
          change,
          index,
          kind: "ADD_ONTOLOGY_ANNOTATION",
          ...addOntologyAnnotation,
        }),
      );
      index += 1;
      continue;
    }
    throw createUnsupportedOntologyChangeError(change, index, operation);
  }
  return Object.freeze(materializedChanges);
};

const freezeDiagnostic = (diagnostic) => {
  if (
    !diagnostic ||
    typeof diagnostic !== "object" ||
    Array.isArray(diagnostic)
  ) {
    throw new TypeError("diagnostic must be a structured object");
  }
  if (!DIAGNOSTIC_SEVERITIES.has(diagnostic.severity)) {
    throw new TypeError("diagnostic severity must be info or warning");
  }
  for (const name of ["code", "message"]) {
    if (typeof diagnostic[name] !== "string" || diagnostic[name].length === 0) {
      throw new TypeError(`diagnostic ${name} must be a non-empty string`);
    }
  }
  for (const name of SOURCE_LOCATION_FIELDS) {
    const minimum = name === "offset" ? 0 : 1;
    if (
      diagnostic[name] !== undefined &&
      (!Number.isSafeInteger(diagnostic[name]) || diagnostic[name] < minimum)
    ) {
      const range = minimum === 0 ? "non-negative" : "positive";
      throw new TypeError(`diagnostic ${name} must be a ${range} integer`);
    }
  }
  return Object.freeze({ ...diagnostic });
};

const requireDocumentFormat = (documentFormat) => {
  if (
    !documentFormat ||
    typeof documentFormat.key !== "string" ||
    documentFormat.key.length === 0 ||
    !Object.isFrozen(documentFormat) ||
    !Array.isArray(documentFormat.mediaTypes) ||
    !Object.isFrozen(documentFormat.mediaTypes) ||
    !Array.isArray(documentFormat.extensions) ||
    !Object.isFrozen(documentFormat.extensions)
  ) {
    throw new TypeError("documentFormat metadata must be immutable");
  }
  return documentFormat;
};

// Index only previous admissions, when the next interval needs them. Each
// snapshot is consumed once, independently of the number of waiting names.
class ImportAllocationPrefix {
  #snapshots = [];
  #kinds = new Map();
  #position = 0;
  include(members) {
    if (members.length) this.#snapshots.push(members);
  }
  async #index(notify, check) {
    const turn = new CooperativeTurn();
    for (const members of this.#snapshots) {
      for (const member of members) {
        if (turn.due()) await turn.wait();
        check();
        for (const entity of readOntologyModel(member).signature()) {
          if (turn.due()) await turn.wait();
          check();
          const iri = entity.iri.value;
          let kinds = this.#kinds.get(iri);
          if (!kinds) this.#kinds.set(iri, (kinds = new Set()));
          if (kinds.has(entity.kind)) continue;
          kinds.add(entity.kind);
          if (entity.kind === OWLObjectKind.ANNOTATION_PROPERTY)
            await notify(iri);
        }
      }
    }
    this.#snapshots.length = 0;
  }
  async advance(occurrence, check) {
    const count = await occurrence.resolveUses(
      (name) => this.#kinds.get(name),
      (notify) => this.#index(notify, check),
    );
    const current = occurrence.parserCount + count + occurrence.remapCount;
    const delta = current - this.#position;
    this.#position = current;
    return delta;
  }
}

class ParseTransaction {
  #annotations = new StructuralSet();
  #axioms;
  #configuration;
  #dataFactory;
  #diagnostics = [];
  #documentFormat;
  #imports = new StructuralSet();
  #jsonLdContexts;
  #rdfDatasetContext;
  #sourceStructure;
  #ontologyID;
  #prefixes;
  #publication;

  constructor(dataFactory, configuration, publication, builtinParser = false) {
    this.#dataFactory =
      configuration.parsingMode === "preserve"
        ? createSourcePreservingDataFactory(dataFactory)
        : dataFactory;
    this.#configuration = configuration;
    this.#publication = publication;
    this.#axioms = builtinParser
      ? new OntologyBuildBuffer(configuration.maxAxioms)
      : new StructuralSet();
    if (builtinParser)
      registerOntologyBuildReceiver(
        this,
        (buffer) => {
          this.#axioms = buffer;
          this.#publication?.addBuiltAxioms(buffer);
        },
        publication?.observeJavaImports,
      );
  }

  getOWLDataFactory() {
    return this.#dataFactory;
  }

  getOntologyID() {
    return (
      this.#ontologyID ??
      this.#publication?.managedOntology.ontology.getOntologyID()
    );
  }

  #recordAxiom(axiom) {
    const axioms = this.#axioms;
    const limit = this.#configuration.maxAxioms;
    // Stable native keys can use the buffer's insertion result below the limit.
    if (
      isOntologyBuildBuffer(axioms) &&
      axioms.size < limit &&
      isFactoryStructuralObject(axiom) &&
      usesNativeStructuralKeys() &&
      Object.getOwnPropertyDescriptor(
        OWLStructuralObject.prototype,
        "toStructuralTuple",
      )?.value === nativeStructuralMethods.toStructuralTuple
    ) {
      return axioms.add(axiom, true);
    }
    if (axioms.has(axiom)) {
      return false;
    }
    if (axioms.size >= limit) {
      throw new ResourceLimitError("The ontology axiom limit was exceeded", {
        limit,
        resource: "maxAxioms",
      });
    }
    axioms.add(axiom);
    return true;
  }

  addAxiom(axiom) {
    if (this.#recordAxiom(axiom)) this.#publication?.addAxiom(axiom);
  }

  addAxioms(axioms) {
    for (const axiom of axioms) this.addAxiom(axiom);
  }

  addAnnotation(annotation) {
    this.#annotations.add(annotation);
    this.#publication?.addAnnotation(annotation);
  }

  addAnnotations(annotations) {
    for (const annotation of annotations) {
      this.addAnnotation(annotation);
    }
  }

  addImportsDeclaration(declaration) {
    if (this.#imports.has(declaration)) return;
    this.#imports.add(declaration);
    return this.#publication?.addImport(declaration);
  }

  async addImportsDeclarations(declarations) {
    for (const declaration of declarations) {
      await this.addImportsDeclaration(declaration);
    }
  }

  addDiagnostic(diagnostic) {
    this.#diagnostics.push(freezeDiagnostic(diagnostic));
  }

  setOntologyID(ontologyID, rdfHeaderCandidates, originalID) {
    this.#ontologyID =
      this.#publication?.setOntologyID(
        ontologyID,
        rdfHeaderCandidates,
        originalID,
      ) ?? ontologyID;
  }

  setDocumentFormat(documentFormat) {
    this.#documentFormat = requireDocumentFormat(documentFormat);
  }

  getDocumentFormat() {
    return this.#documentFormat;
  }

  setPrefixes(prefixes) {
    if (
      !prefixes ||
      typeof prefixes !== "object" ||
      Array.isArray(prefixes) ||
      Object.entries(prefixes).some(
        ([prefix, iri]) =>
          typeof prefix !== "string" || typeof iri !== "string",
      )
    ) {
      throw new TypeError("prefixes must be a string-to-string object");
    }
    this.#prefixes = Object.freeze({ ...prefixes });
  }

  setJsonLdContexts(contexts) {
    if (!Array.isArray(contexts)) {
      throw new TypeError("jsonLdContexts must be an array");
    }
    this.#jsonLdContexts = Object.freeze([...contexts]);
  }

  setRdfDatasetContext({ merged, selectedGraph }) {
    if (typeof merged !== "boolean") {
      throw new TypeError("RDF dataset context merged must be a boolean");
    }
    if (
      !selectedGraph ||
      !["BlankNode", "DefaultGraph", "NamedNode"].includes(
        selectedGraph.termType,
      )
    ) {
      throw new TypeError(
        "RDF dataset context selectedGraph must be an RDF/JS graph term",
      );
    }
    // Graph selection is document-loading metadata, not OWL semantics. Keep it
    // on the parse transaction so it survives manager publication without
    // contaminating axioms or ontology identity.
    this.#rdfDatasetContext = Object.freeze({ merged, selectedGraph });
  }

  setSourceStructure(structure) {
    this.#sourceStructure = structure;
  }

  commit(defaultFormat, documentIRI, retainBuild = false) {
    this.#publication?.flush?.();
    const ontologyID = this.#ontologyID || this.#dataFactory.getOWLOntologyID();
    const managedOntology = retainBuild
      ? {
          buildBuffer: this.#axioms,
          ontology: {
            getOntologyID: () => ontologyID,
            getImportsDeclarations: () => this.#imports,
            getAnnotations: () => this.#annotations,
            getAxioms: () => this.#axioms,
          },
        }
      : (this.#publication?.managedOntology ??
        createManagerOwnedOWLOntology({
          annotations: this.#annotations,
          axioms: this.#axioms,
          imports: this.#imports,
          ontologyID,
        }));
    return {
      context: {
        diagnostics: [...this.#diagnostics],
        documentIRI,
        format: this.#documentFormat || defaultFormat,
        ...(this.#sourceStructure === undefined
          ? {}
          : { sourceStructure: this.#sourceStructure }),
        ...(this.#prefixes === undefined ? {} : { prefixes: this.#prefixes }),
        ...(this.#jsonLdContexts === undefined
          ? {}
          : { jsonLdContexts: this.#jsonLdContexts }),
        ...(this.#rdfDatasetContext === undefined
          ? {}
          : this.#rdfDatasetContext),
      },
      ...managedOntology,
    };
  }
}

const normalizeConfiguration = (configuration, behaviorProfileId) => {
  if (configuration instanceof OWLOntologyLoaderConfiguration) {
    if (
      OWLOntologyLoaderConfiguration.prototype.getBehaviorProfileId.call(
        configuration,
      ) !== behaviorProfileId
    )
      throw new TypeError(
        "Loader configuration and manager behavior profiles must match",
      );
    // All consumers receive the admitted private identity and native settings,
    // even when a caller subclasses the configuration's public query methods.
    return OWLOntologyLoaderConfiguration.prototype.with.call(
      configuration,
      {},
    );
  }
  const normalized = new OWLOntologyLoaderConfiguration({
    behaviorProfileId,
    ...configuration,
  });
  return normalizeConfiguration(normalized, behaviorProfileId);
};

const normalizeSource = (source, documentIRI, configuration) => {
  if (typeof source === "string") {
    return new StringDocumentSource(source, { documentIRI });
  }
  const size = documentByteLength(source);
  if (size !== undefined) {
    if (size > configuration.maxInputBytes)
      throw new ResourceLimitError(
        "The ontology input byte limit was exceeded",
        {
          resource: "maxInputBytes",
          limit: configuration.maxInputBytes,
          observed: size,
        },
      );
    return new StreamDocumentSource(source, { documentIRI });
  }
  const streamed = source instanceof StreamDocumentSource;
  for (const method of [
    "getContentType",
    "getDocumentIRI",
    "getFileName",
    streamed ? "openBytes" : "getText",
  ]) {
    if (typeof source?.[method] !== "function") {
      throw new TypeError(
        "source must implement the ontology document source contract",
      );
    }
  }
  const text = streamed ? undefined : source.getText();
  const metadata = readDocumentSourceMetadata(source);
  metadata.documentIRI ??= documentIRI;
  return streamed
    ? normalizeStreamDocumentSource(source, metadata)
    : new StringDocumentSource(text, metadata);
};

async function loadAuthorizedDocument(loader, documentIRI, context) {
  const scope = documentAcquisitionScope(context.config, [context.signal]);
  const { signal } = scope;
  // Existing import adapters receive the caller's original signal by identity.
  const options =
    context.purpose === "ontology-document"
      ? Object.freeze({ ...context, signal })
      : context;
  try {
    await scope.run(() =>
      assertDocumentLoaderAuthorization(loader, documentIRI, options),
    );
    const loaded = await scope.run(() => loader.load(documentIRI, options));
    const finalIRI = loaded?.getDocumentIRI?.();
    if (finalIRI && finalIRI.value !== documentIRI.value)
      await scope.run(() =>
        assertDocumentLoaderAuthorization(
          loader,
          finalIRI,
          Object.freeze({ ...options, requestedDocumentIRI: documentIRI }),
        ),
      );
    return loaded;
  } finally {
    scope.close();
  }
}

const isHttpIRI = (iri) => {
  try {
    const protocol = new URL(iri.value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

// Replay one root import against the captured index. An exact provisional
// self hit precedes the outside-closure check. Only previously requested
// keys are eligible for retained-ID lookup after an identity miss.
function selectStorageImport(iri, provisional, facts) {
  if (
    (provisional?.ontologyIRI?.value === iri &&
      (!provisional.versionIRI || !facts.named)) ||
    (provisional?.versionIRI?.value === iri && !facts.indexed)
  )
    return { kind: "self" };
  if (facts.indexed) return facts.indexed;
  if (facts.requested) return facts.retained;
  return facts.fresh;
}

function capturedImportSignature(root) {
  return (check, provisional) => {
    const seen = new Set();
    const installed = new Map();
    return function* (iri) {
      const facts = root.edges.get(iri);
      if (!facts) return;
      const selection = selectStorageImport(iri, provisional, facts);
      if (selection.kind === "outside")
        throw new OWLOntologyStorageError(
          "The serialized import selects a document outside the captured closure",
          { reason: "ONTOLOGY_NOT_REPRESENTABLE", effectiveIRI: iri },
        );
      if (selection.kind === "self") {
        installed.set(iri, null);
        return;
      }
      if (selection.kind === "unavailable") return;
      // An earlier alias can already have contributed this member. The
      // current import still binds its own key for subsequent descendants.
      if (facts.indexed || !facts.requested)
        installed.set(iri, selection.target);
      const stack = [selection.target];
      while (stack.length) {
        const turn = check();
        if (turn) yield turn;
        const current = stack.pop();
        if (seen.has(current)) continue;
        seen.add(current);
        yield* readOntologyModel(current.snapshot).signature();
        for (const [key, child] of current.edges) {
          const pause = check();
          if (pause) yield pause;
          const next = installed.has(key) ? installed.get(key) : child;
          if (next) stack.push(next);
        }
      }
    };
  };
}

/** Native friend: returns a private closure only for the original public method.
 * Overrides and foreign managers continue through the public iterable contract.
 */
export let readNativeManagerImportsClosure;

export class OWLOntologyManager {
  static {
    const nativeMethod = this.prototype.getImportsClosure;
    readNativeManagerImportsClosure = (manager, method, ontology) =>
      method === nativeMethod && #managedOntologyIndex in manager
        ? manager.#readImportsClosureEntry(ontology, "getImportsClosure")
            .closureSet
        : undefined;
  }
  #behaviorContext;
  #dataFactory;
  #documentLoader;
  #iriMappers;
  #managedOntologyIndex = new ManagedOntologyIndex();
  #managedOntologyStates = new WeakMap();
  #registry;
  #storerRegistry = createDefaultStorerRegistry();
  #writerConfiguration;
  #loaderConfiguration;
  #loaderConfigurationsByOntologyID = new Map();
  #requestedImportIRIs = new Set();
  #retainedImports = new Map();
  // Only successful private Java RDF publications contribute. Concurrent
  // roots each keep their own start and add deltas rather than end positions.
  #javaPublishedAllocations = 0;
  // A compatible reader can encounter another parsing mode's provisional
  // registration. This barrier does not opt that producer into RDF policy.
  #registrations = new WeakMap();
  #retryEdges = new Map();
  #bindingOwners = new Map();
  #resolving = new Map();
  #importDeclarationsRevision = 0;
  #javaClosureCache = new WeakMap();
  #registeredClosureCache = new WeakMap();
  #externalDocumentIRIsByOntology = new WeakMap();
  #rdfXmlFormats = new WeakMap();

  constructor({
    behaviorProfileId,
    dataFactory,
    documentLoader,
    iriMappers = [],
    registry,
  } = {}) {
    this.#behaviorContext = new OntologyBehaviorContext(behaviorProfileId);
    this.#writerConfiguration = new OWLOntologyWriterConfiguration({
      behaviorProfileId,
    });
    this.#loaderConfiguration = new OWLOntologyLoaderConfiguration({
      behaviorProfileId,
    });
    if (!iriMappers || typeof iriMappers[Symbol.iterator] !== "function") {
      throw new TypeError("iriMappers must be iterable");
    }
    const normalizedDataFactory =
      dataFactory || new OWLDataFactory({ behaviorProfileId });
    if (typeof normalizedDataFactory.getOWLOntologyID !== "function") {
      throw new TypeError("dataFactory must implement getOWLOntologyID()");
    }
    const factoryDefinition = readDataFactoryBehaviorDefinition(
      normalizedDataFactory,
    );
    if (
      factoryDefinition
        ? factoryDefinition !== this.#behaviorContext.behaviorProfileDefinition
        : this.#behaviorContext.behaviorProfileDefinition.behaviorProfileId !==
          "normative-v1"
    ) {
      throw new TypeError(
        "Manager and data factory behavior profiles must match",
      );
    }
    if (
      documentLoader !== undefined &&
      typeof documentLoader?.load !== "function"
    ) {
      throw new TypeError("documentLoader must implement load()");
    }
    const normalizedIriMappers = [...iriMappers];
    for (const mapper of normalizedIriMappers) {
      if (!mapper || typeof mapper.getDocumentIRI !== "function") {
        throw new TypeError("Each IRI mapper must implement getDocumentIRI()");
      }
    }
    const normalizedRegistry =
      registry ||
      new OWLParserRegistry([
        owlXmlParserDescriptor,
        jsonLdParserDescriptor,
        rdfXmlParserDescriptor,
        nQuadsParserDescriptor,
        nTriplesParserDescriptor,
        triGParserDescriptor,
        turtleParserDescriptor,
        dlSyntaxParserDescriptor,
        // The narrower original-KRSS dialect precedes KRSS2 for a generic
        // `.krss` ambiguity; content evidence and exact hints still outrank it.
        krss1ParserDescriptor,
        krss2ParserDescriptor,
        functionalSyntaxParserDescriptor,
        manchesterSyntaxParserDescriptor,
      ]);
    if (typeof normalizedRegistry.resolveCandidates !== "function") {
      throw new TypeError("registry must implement resolveCandidates()");
    }
    this.#dataFactory = normalizedDataFactory;
    this.#documentLoader = documentLoader;
    this.#iriMappers = Object.freeze(normalizedIriMappers);
    this.#registry = normalizedRegistry;
  }

  getOWLDataFactory() {
    return this.#dataFactory;
  }

  getBehaviorProfileId() {
    return this.#behaviorContext.behaviorProfileDefinition.behaviorProfileId;
  }

  getOntologyWriterConfiguration() {
    return this.#writerConfiguration;
  }

  getOntologyLoaderConfiguration() {
    return this.#loaderConfiguration;
  }

  setOntologyLoaderConfiguration(configuration) {
    OWLOntologyLoaderConfiguration.prototype.getConnectionTimeout.call(
      configuration,
    );
    if (
      OWLOntologyLoaderConfiguration.prototype.getBehaviorProfileId.call(
        configuration,
      ) !== this.#behaviorContext.behaviorProfileDefinition.behaviorProfileId
    )
      throw new TypeError(
        "Loader configuration and manager behavior profiles must match",
      );
    this.#loaderConfiguration = configuration;
  }

  setOntologyWriterConfiguration(configuration) {
    readOntologyWriterConfiguration(configuration);
    if (
      OWLOntologyWriterConfiguration.prototype.getBehaviorProfileId.call(
        configuration,
      ) !== this.#behaviorContext.behaviorProfileDefinition.behaviorProfileId
    )
      throw new TypeError(
        "Writer configuration and manager behavior profiles must match",
      );
    this.#writerConfiguration = configuration;
  }

  createOntology(ontologyID = this.#dataFactory.getOWLOntologyID()) {
    const { ontology, ontologyState } = createManagerOwnedOWLOntology({
      ontologyID,
    });
    const registration = this.#managedOntologyIndex.beginLoadSession();
    try {
      const defaultDocumentIRI =
        ontologyID.versionIRI ?? ontologyID.ontologyIRI;
      registration.stageOntology(ontology, {
        documentIRI:
          this.#behaviorContext.behaviorProfileDefinition.ontologyIdentityPolicy
            .registerDefaultDocumentIRI && defaultDocumentIRI
            ? this.#mapDocumentIRI(defaultDocumentIRI)
            : undefined,
      });
      const participants = this.#managedOntologyIndex
        .ontologies()
        .map((member) => [member, readOntologySnapshot(member)]);
      for (const [member, snapshot] of participants)
        for (const declaration of snapshot.authoredImportDeclarations) {
          if (
            this.#managedOntologyIndex.hasResolvedImport(
              member,
              declaration.iri,
            )
          )
            continue;
          const imported =
            registration.getOntologyByIRI(
              declaration.iri,
              this.#behaviorContext.behaviorProfileDefinition
                .ontologyIdentityPolicy,
            ) ??
            registration.getOntologyByDocumentIRI(
              this.#mapDocumentIRI(declaration.iri),
            );
          if (imported)
            registration.stageDirectImport(member, imported, declaration.iri);
        }
      registration.assertCurrentRevision();
      if (
        participants.some(
          ([member, snapshot]) =>
            readOntologySnapshot(member).revision !== snapshot.revision,
        )
      )
        throw new OWLOntologyStateError(
          "Ontology registration encountered a stale import participant",
        );
      registration.commit();
    } catch (error) {
      registration.discard();
      throw error;
    }
    this.#managedOntologyStates.set(ontology, ontologyState);
    bindManagedOntology(
      ontology,
      () => this.#readImportsClosure(ontology, "readLoadedImportsClosure"),
      (member, iri) =>
        this.#managedOntologyIndex.hasResolvedImport(member, iri),
      this,
      this.#behaviorContext.behaviorProfileDefinition,
    );
    return ontology;
  }

  #registeredOntology(ontologyID) {
    const exact = this.#managedOntologyIndex.getOntologyByID(ontologyID);
    if (
      exact ||
      !this.#behaviorContext.behaviorProfileDefinition.ontologyIdentityPolicy
        .allowNamedIDFallback
    )
      return exact;
    if (ontologyID.ontologyIRI)
      return this.#managedOntologyIndex.getFirstOntologyByOntologyIRI(
        ontologyID.ontologyIRI,
      );
  }

  getOntology(ontologyID) {
    const registered = this.#registeredOntology(ontologyID);
    if (registered) return registered;
    if (
      this.#behaviorContext.behaviorProfileDefinition.ontologyIdentityPolicy
        .allowNamedIDFallback &&
      ontologyID.ontologyIRI
    ) {
      const documentIRI = this.#mapDocumentIRI(
        ontologyID.versionIRI ?? ontologyID.ontologyIRI,
      );
      if (this.#managedOntologyIndex.getOntologyByDocumentIRI(documentIRI))
        throw new OWLOntologyStateError(
          "An ontology document with this IRI is already registered",
          { documentIRI, ontologyID, operation: "getOntology" },
        );
    }
    return undefined;
  }

  /** Java-compatible access to this manager's loaded format; authored ontologies have none. */
  getOntologyFormat(ontology) {
    if (
      this.#behaviorContext.behaviorProfileDefinition.ontologyChangePolicy
        .permitsSameProfileForeignTargets &&
      readOntologyOwner(ontology) !== this
    ) {
      this.#requireManagedOntologyState(ontology, "getOntologyFormat");
      const registered = this.#managedOntologyIndex.getOntologyByID(
        ontology.getOntologyID(),
      );
      return registered ? this.getOntologyFormat(registered) : undefined;
    }
    const metadata = this.#requireManagedOntologyState(
      ontology,
      "getOntologyFormat",
    ).createSnapshot().documentMetadata;
    const format = metadata?.format;
    if (format?.key !== "rdfxml") return format;
    if (!this.#rdfXmlFormats.has(format)) {
      const outputFormat = copyDocumentFormatState(
        format,
        new RDFXMLDocumentFormat(),
      );
      outputFormat.copyPrefixesFrom(
        new Map(
          Object.entries(metadata.prefixes ?? {}).filter(
            ([name, namespace]) => name !== ":" || namespace !== "",
          ),
        ),
      );
      this.#rdfXmlFormats.set(format, outputFormat);
    }
    return this.#rdfXmlFormats.get(format);
  }

  addAxiom(ontology, axiom) {
    return this.#applySingleAxiomChange(true, ontology, axiom, "addAxiom");
  }

  addAxioms(ontology, axioms) {
    return this.#addAxiomIterable(ontology, axioms, "addAxioms");
  }

  /** Remove an exact annotated axiom using the selected profile's change result. */
  removeAxiom(ontology, axiom) {
    return this.#applySingleAxiomChange(false, ontology, axiom, "removeAxiom");
  }

  /** Materialize and validate all removals before publishing any participant. */
  removeAxioms(ontology, axioms) {
    const materialized = materializeAxiomIterable(axioms, {
      operation: "removeAxioms",
    });
    this.#requireManagedOntologyState(ontology, "removeAxioms");
    return this.#applyChangeIterable(
      materialized.map((axiom) => new RemoveAxiom(ontology, axiom)),
      "removeAxioms",
    );
  }

  /** Apply one nominal change through the selected profile's batch boundary. */
  applyChange(change) {
    return this.#applyChangeIterable([change], "applyChange");
  }

  /** Materialize the iterable, then apply its nominal changes.
   * Normative changes publish atomically and return whether final state differs.
   * Java changes publish sequentially and return ChangeApplied; an exception
   * retains earlier changes. Import edits resolve loaded documents without I/O.
   */
  applyChanges(changes) {
    return this.#applyChangeIterable(changes, "applyChanges");
  }

  /**
   * Save this manager's ontology through the explicit format/target overload.
   * Capture one committed revision before asynchronous work; rendering cannot
   * observe a mixture of revisions or modify the target before completion.
   * @returns {Promise<void>}
   */
  async saveOntology(ontology, format, target) {
    const state = this.#requireManagedOntologyState(ontology, "saveOntology");
    // Java renderers obtain preferences from the ontology's owning manager,
    // including when a second manager invokes the save operation.
    const owner = readOntologyOwner(ontology);
    const writerContext = readOntologyWriterConfiguration(
      owner.#writerConfiguration,
    );
    const snapshot = state.createSnapshot();
    await this.#storerRegistry.store(
      snapshot,
      format,
      target,
      writerContext,
      this.#behaviorContext.behaviorProfileDefinition,
      () => owner.#captureSwrlStorageImportContext(ontology, snapshot),
    );
  }

  #captureSwrlStorageImportContext(ontology, snapshot) {
    // Capture bindings and immutable revisions now. Neither manager nor
    // mutable ontology handles are consulted when the writer later reads.
    const root = { snapshot, edges: new Map() };
    const captured = new Map([[ontology, root]]);
    const completed = (target) => {
      if (target !== ontology && !this.#registrations.has(target))
        return target;
    };
    for (const node of captured.values()) {
      for (const { iri } of node.snapshot.authoredImportDeclarations) {
        const target = completed(this.#resolveJavaImport(iri, true));
        if (!target) continue;
        let child = captured.get(target);
        if (!child) {
          child = { snapshot: readOntologySnapshot(target), edges: new Map() };
          captured.set(target, child);
        }
        node.edges.set(iri.value, child);
      }
    }
    // Only the root will be serialized. Child edges already describe
    // completed imports and retain their original registration identities.
    const effective = new Map();
    const classify = (member) => {
      if (!completed(member)) return { kind: "unavailable" };
      const target = captured.get(member);
      return target ? { kind: "captured", target } : { kind: "outside" };
    };
    for (const { iri } of snapshot.authoredImportDeclarations) {
      const key = javaSynonym(iri.value);
      const original = root.edges.get(iri.value);
      const prior = effective.get(key);
      if (prior) {
        if (prior.original !== original)
          throw new OWLOntologyStorageError(
            "Different import bindings collapse to one RDF identifier",
            {
              reason: "ONTOLOGY_NOT_REPRESENTABLE",
              importIRI: iri,
              effectiveIRI: key,
            },
          );
        continue;
      }
      const emitted = key === iri.value ? iri : IRI.create(key);
      const current = this.#managedOntologyIndex.getOntologyByIRI(
        emitted,
        this.#behaviorContext.behaviorProfileDefinition.ontologyIdentityPolicy,
        ontology,
      );
      // A mapper is not available during verification. Only the exact
      // previously bound registration can stand as evidence in that case.
      const fresh = this.#iriMappers.length
        ? this.#boundMember(key)
        : this.#managedOntologyIndex.getOntologyByDocumentIRI(emitted);
      effective.set(key, {
        original,
        named: current?.getOntologyID().ontologyIRI?.value === key,
        indexed: current && classify(current),
        requested: this.#requestedImportIRIs.has(key),
        retained: classify(this.#resolveJavaImport(emitted, true)),
        fresh: classify(fresh),
      });
    }
    root.edges = effective;
    return capturedImportSignature(root);
  }

  importsClosure(ontology) {
    return this.#readImportsClosureEntry(ontology, "importsClosure").closure;
  }

  #readImportsClosureEntry(ontology, operation) {
    if (
      this.#behaviorContext.behaviorProfileDefinition.ontologyLoadingPolicy
        .importResolution === "retained-id"
    ) {
      const indexRevision = this.#managedOntologyIndex.revision;
      const importedCount = this.#retainedImports.size;
      const importDeclarationsRevision = this.#importDeclarationsRevision;
      const cached = this.#javaClosureCache.get(ontology);
      if (
        cached &&
        cached.indexRevision === indexRevision &&
        cached.importedCount === importedCount &&
        cached.importDeclarationsRevision === importDeclarationsRevision
      ) {
        return cached;
      }
      const result = new Set();
      const pending = [ontology];
      while (pending.length) {
        const member = pending.pop();
        if (result.has(member)) continue;
        if (!this.#managedOntologyIndex.getOntologyByID(member.getOntologyID()))
          throw new OWLOntologyStateError(
            "The ontology is not registered in this manager",
            { ontology: member, operation },
          );
        result.add(member);
        for (const declaration of readOntologySnapshot(member)
          .authoredImportDeclarations) {
          const imported = this.#resolveJavaImport(declaration.iri);
          if (imported) pending.push(imported);
        }
      }
      const closure = Object.freeze([...result]);
      const entry = {
        closure,
        closureSet: result,
        importedCount,
        indexRevision,
        importDeclarationsRevision,
      };
      this.#javaClosureCache.set(ontology, entry);
      return entry;
    }
    const indexRevision = this.#managedOntologyIndex.revision;
    const cached = this.#registeredClosureCache.get(ontology);
    if (cached && cached.indexRevision === indexRevision) {
      return cached;
    }
    const closure = this.#managedOntologyIndex.createImportsClosureSnapshot(
      ontology,
      { operation },
    );
    const entry = {
      closure,
      closureSet: new Set(closure),
      indexRevision,
    };
    this.#registeredClosureCache.set(ontology, entry);
    return entry;
  }

  #readImportsClosure(ontology, operation) {
    return this.#readImportsClosureEntry(ontology, operation).closure;
  }

  getImportsClosure(ontology) {
    return new Set(
      this.#readImportsClosureEntry(ontology, "getImportsClosure").closureSet,
    );
  }

  #boundMember(key) {
    const previous = this.#retainedImports.get(key)?.member.deref();
    if (previous && this.#managedOntologyIndex.hasOntology(previous))
      return previous;
  }

  #resolveJavaImport(importIRI, indexOnly = false) {
    // A withdrawn mapped edge still names its resolved document. Until
    // an authorized resolution supersedes it, a raw alias cannot fill it.
    const binding = this.#bindingOwners.get(importIRI.value);
    if (binding?.state === "active") {
      const current = binding.member;
      return this.#managedOntologyIndex.getOntologyByID(
        current.getOntologyID(),
      ) === current
        ? current
        : undefined;
    }
    if (binding && this.#retryEdges.get(binding.document) === binding)
      return this.#managedOntologyIndex.getOntologyByDocumentIRI(
        IRI.create(binding.document),
      );
    const retained = this.#retainedImports.get(importIRI.value);
    const flight = this.#resolving.get(importIRI.value);
    const selected = flight?.selection;
    const document =
      selected && selected.version === flight.version
        ? selected.document
        : importIRI;
    if (retained) {
      if (!indexOnly) return this.getOntology(retained.id);
      const registered = this.#registeredOntology(retained.id);
      if (registered) return registered;
      // A stale ID is not a document lookup. Without a mapper the actual
      // document registration is independent evidence. With one, keep
      // only the proven member while this manager still owns it.
      if (this.#iriMappers.length) return this.#boundMember(importIRI.value);
      return this.#managedOntologyIndex.getOntologyByDocumentIRI(importIRI);
    }
    return (
      this.#managedOntologyIndex.getOntologyByIRI(
        importIRI,
        this.#behaviorContext.behaviorProfileDefinition.ontologyIdentityPolicy,
      ) ?? this.#managedOntologyIndex.getOntologyByDocumentIRI(document)
    );
  }

  // Contributions were selected at the actual import event. Final manager
  // bindings cannot grant retroactive access to later registrations.
  #javaImportSignature(history) {
    if (!history?.imports.size) return undefined;
    return (check) =>
      function* (iri) {
        for (const snapshot of history.imports.get(iri)?.members ?? []) {
          const turn = check();
          if (turn) yield turn;
          yield* readOntologyModel(snapshot).signature();
        }
      };
  }

  // A fresh receipt owns one immutable dependency tree. As ancestors
  // finish, each admission prepends constraints to the same inner path.
  // Only successful set membership can be reused, never reachability.
  async #admittedMembers(result, contributed, configuration, proofs) {
    const turn = new CooperativeTurn();
    for (;;) {
      const revision = this.#managedOntologyIndex.revision;
      const bindings = this.#importDeclarationsRevision;
      const pending = [
        { edge: result, iri: result.iri, target: result.target },
      ];
      const ancestors = new Set(),
        limits = [],
        fresh = new Map();
      let work = 0;
      while (pending.length) {
        if (++work % 512 === 0 && turn.due()) await turn.wait();
        this.#throwIfAborted(configuration);
        const frame = pending.pop();
        if (frame.leave) {
          if (frame.limit) limits.pop();
          if (frame.document) ancestors.delete(frame.document);
          continue;
        }
        const { edge, iri, target: current, recheck } = frame;
        const { approved, dependencies } = edge;
        if (
          !current ||
          (!approved && !dependencies) ||
          ancestors.has(current) ||
          this.#registrations.has(current) ||
          frame.visited?.has(current) ||
          this.#resolveJavaImport(iri) !== current ||
          this.#managedOntologyIndex.getOntologyByID(
            current.getOntologyID(),
          ) !== current ||
          (approved && !approved.has(current))
        )
          continue;
        if (recheck && recheck.target !== current) continue;
        const limit = recheck?.approved ? recheck : undefined;
        if (limit) limits.push(limit);
        if (limits.length) {
          let proof = proofs.get(edge);
          const suffix = proof?.get(current);
          let permitted = true;
          for (const receipt of limits) {
            if (++work % 512 === 0 && turn.due()) await turn.wait();
            this.#throwIfAborted(configuration);
            if (receipt === suffix) break;
            if (!receipt.approved.has(current)) {
              permitted = false;
              break;
            }
          }
          if (!permitted) {
            if (limit) limits.pop();
            continue;
          }
          if (!proof) proofs.set(edge, (proof = new WeakMap()));
          proof.set(current, limits[0]);
        }
        // A reused branch has its own grant and visited set. Its descendants
        // share that origin. Never reopen an enclosing fresh document using
        // a live predicate lookup in place of its original child receipts.
        const visited = approved ? (frame.visited ?? new Set()) : undefined;
        if (visited) visited.add(current);
        else ancestors.add(current);
        if (!visited || limit)
          pending.push({
            leave: true,
            limit,
            document: visited ? undefined : current,
          });
        const snapshot = readOntologySnapshot(current);
        if (!contributed.has(current)) fresh.set(current, snapshot);
        for (const declaration of snapshot.authoredImportDeclarations) {
          if (++work % 512 === 0 && turn.due()) await turn.wait();
          this.#throwIfAborted(configuration);
          const child = declaration.iri;
          if (visited) {
            pending.push({
              edge,
              iri: child,
              target: this.#resolveJavaImport(child),
              visited,
            });
          } else {
            const nested = dependencies.get(child.value);
            if (nested?.target)
              pending.push({
                edge: nested,
                iri: child,
                target: nested.target,
                recheck: edge.rechecks?.get(child.value),
              });
          }
        }
      }
      if (
        revision !== this.#managedOntologyIndex.revision ||
        bindings !== this.#importDeclarationsRevision
      )
        continue;
      for (const member of fresh.keys()) contributed.add(member);
      return Object.freeze([...fresh.values()]);
    }
  }

  async loadOntologyFromOntologyDocument(source, configuration) {
    const result = await this.loadOntologyGraphFromOntologyDocument(
      source,
      configuration,
    );
    return result.ontology;
  }

  async loadOntologyGraphFromOntologyDocument(source, configuration) {
    const normalizedConfiguration = normalizeConfiguration(
      configuration ?? this.#loaderConfiguration,
      this.#behaviorContext.behaviorProfileDefinition.behaviorProfileId,
    );
    this.#throwIfAborted(normalizedConfiguration);
    const allocationStart = this.#javaPublishedAllocations;
    let documentIRI;
    if (source instanceof IRI) {
      documentIRI = IRI.create(source);
      if (!this.#documentLoader)
        throw new DocumentLoadError(
          "Loading a document IRI requires a document loader",
          { documentIRI },
        );
      source = await loadAuthorizedDocument(
        this.#documentLoader,
        documentIRI,
        Object.freeze({
          config: normalizedConfiguration,
          purpose: "ontology-document",
          preferByteSource: true,
          signal: normalizedConfiguration.signal,
        }),
      );
      this.#throwIfAborted(normalizedConfiguration);
      if (source === undefined || source === null)
        throw new DocumentLoadError(
          "The loader did not resolve the ontology document",
          { documentIRI },
        );
    }
    const normalizedSource = normalizeSource(
      source,
      documentIRI,
      normalizedConfiguration,
    );

    if (
      this.#behaviorContext.behaviorProfileDefinition.ontologyLoadingPolicy
        .publication === "document"
    ) {
      const session = {
        entries: [],
        importCount: 0,
        javaAllocations: allocationStart,
        // A whole load, including its non-RDF dependencies and failed
        // syntax candidates, shares the same publication contract.
        orderedPublication:
          javaTraversalEnabled(normalizedConfiguration) &&
          usesJavaRdfHandlerOrder(
            this.#behaviorContext.behaviorProfileDefinition.behaviorProfileId,
            normalizedConfiguration.parsingMode,
          ),
      };
      const { ontology } = await this.#loadDocument(
        normalizedSource,
        normalizedConfiguration,
        session,
        0,
        documentIRI,
      );
      return Object.freeze({
        ontology,
        importsClosure: this.importsClosure(ontology),
        documents: Object.freeze(
          session.entries.map(({ context, ontology: member }) =>
            Object.freeze({ context, ontology: member }),
          ),
        ),
      });
    }

    const managedOntologyLoadSession =
      this.#managedOntologyIndex.beginLoadSession();
    const session = {
      entries: [],
      entriesByOntology: new Map(),
      importCount: 0,
      managedOntologyIndexSession: managedOntologyLoadSession,
    };
    let documentPublications;
    let root;
    try {
      root = await this.#loadDocument(
        normalizedSource,
        normalizedConfiguration,
        session,
        0,
        documentIRI,
      );
      // OWL 2 canonical parsing CP 3 runs only after CP 2 has discovered the
      // complete import graph. Keep all provisional objects session-private.
      const reconstructionInputs = new Map();
      const sourceRolesByOntology = new Map();
      const roleDependents = new Map();
      for (const entry of session.entries) {
        if (!entry.prepared) {
          if (normalizedConfiguration.parsingMode === "preserve")
            sourceRolesByOntology.set(
              entry.ontology,
              createSourceStructure(
                entry.ontology,
                entry.context.sourceStructure,
              ).roles,
            );
          continue;
        }
        const declarations = new StructuralSet();
        const importedMembers = [];
        // Start from authored declarations, not provisional use roles that
        // were discovered before imported OWL declarations were available.
        sourceRolesByOntology.set(
          entry.ontology,
          (entry.prepared.sourceRoles ?? []).filter(
            ({ origin }) => origin === "declaration",
          ),
        );
        for (const member of managedOntologyLoadSession.getImportsClosure(
          entry.ontology,
        )) {
          // The translator reads this document's own declarations itself.
          // Seeding those first would suppress local legacy normalization.
          if (member === entry.ontology) continue;
          importedMembers.push(member);
          if (!roleDependents.has(member))
            roleDependents.set(member, new Set());
          roleDependents.get(member).add(entry);
          const prepared = session.entriesByOntology.get(member)?.prepared;
          const entities = prepared
            ? prepared.declarations
            : [...member.getAxioms()]
                .filter(
                  (axiom) => axiom.kind === OWLObjectKind.DECLARATION_AXIOM,
                )
                .map((axiom) => axiom.entity);
          for (const entity of entities) declarations.add(entity);
        }
        reconstructionInputs.set(entry, { declarations, importedMembers });
      }
      const importedRoles = (entry) =>
        reconstructionInputs
          .get(entry)
          .importedMembers.flatMap(
            (member) =>
              sourceRolesByOntology.get(member) ??
              readSourceEvidence(member).structure?.roles ??
              [],
          );
      if (normalizedConfiguration.parsingMode === "preserve") {
        // Defaults can unlock further specific roles. Recompute derived OWL
        // and generic facts from authored seeds when this happens; a former
        // generic use must never become independent evidence for itself.
        // Every pass spends the document's original timeout/cancellation budget.
        const authoredSeeds = new Map(sourceRolesByOntology);
        const defaults = new Map();
        const equalRoles = (left, right, changedRole) =>
          equalRoleEvidence(
            left,
            right,
            () => this.#throwIfAborted(normalizedConfiguration),
            changedRole,
          );
        let previousPass;
        for (;;) {
          sourceRolesByOntology.clear();
          for (const [ontology, roles] of authoredSeeds)
            sourceRolesByOntology.set(ontology, [
              ...roles,
              ...(defaults.get(ontology) ?? []),
            ]);
          let fixedSeeds = new Map(sourceRolesByOntology);
          for (const stage of ["explicit", "owl", "rdfs", "complete"]) {
            const pending = new Set(reconstructionInputs.keys());
            const checkpoint = () =>
              new ImportRoleCycle(pending, equalRoles, () =>
                this.#throwIfAborted(normalizedConfiguration),
              );
            // A single document never enqueues itself through the imports
            // closure. Its own fixed point is checked inside the interpreter.
            let cycle = pending.size > 1 ? checkpoint() : undefined;
            const reconsiderImports = new Map();
            while (pending.size) {
              this.#throwIfAborted(normalizedConfiguration);
              const entry = pending.values().next().value;
              pending.delete(entry);
              if (!entry.prepared.discoverSourceRoles) continue;
              const prior = {
                roles: sourceRolesByOntology.get(entry.ontology),
                defaults: defaults.get(entry.ontology),
              };
              const retry = reconsiderImports.get(entry);
              const discovered = await entry.prepared.discoverSourceRoles(
                reconstructionInputs.get(entry).declarations,
                [
                  ...(fixedSeeds.get(entry.ontology) ?? []),
                  ...importedRoles(entry),
                ],
                stage,
                retry && {
                  changed: retry,
                  prior: prior.roles.find((role) => role.evidence)?.evidence,
                },
              );
              const roles = [
                ...(defaults.get(entry.ontology) ?? []),
                ...discovered.roles,
              ];
              if (stage === "complete")
                defaults.set(entry.ontology, discovered.defaultRoles);
              const changed = !equalRoles(
                prior.roles,
                roles,
                cycle && ((key) => cycle.recordChangedRole(entry, key)),
              );
              sourceRolesByOntology.set(entry.ontology, roles);
              if (changed)
                for (const dependent of roleDependents.get(entry.ontology) ??
                  [])
                  pending.add(dependent);
              if (
                cycle?.repeated(pending, entry, prior, {
                  roles,
                  defaults: defaults.get(entry.ontology),
                })
              ) {
                // Retry only transfers on the recurrent dependency path.
                // An acyclic importer may observe the loop but cannot feed it.
                let added = false;
                for (const [member, keys] of cycle.changedRoles()) {
                  for (const dependent of roleDependents.get(member.ontology) ??
                    []) {
                    this.#throwIfAborted(normalizedConfiguration);
                    if (!roleDependents.get(dependent.ontology)?.has(member))
                      continue;
                    const selected =
                      reconsiderImports.get(dependent) ?? new Set();
                    for (const key of keys) {
                      this.#throwIfAborted(normalizedConfiguration);
                      if (selected.has(key)) continue;
                      selected.add(key);
                      added = true;
                    }
                    reconsiderImports.set(dependent, selected);
                  }
                }
                if (!added)
                  throw new OWLSyntaxError(
                    "The imported RDF property roles require incompatible conditional selections",
                    {
                      reason: "RDF_INCOMPATIBLE_PROPERTY_ROLES",
                    },
                  );
                cycle = checkpoint();
              }
            }
            // Later stages can replay the explicit stage's local selections.
            // Imported facts remain inputs, never owned declarations.
            if (stage === "explicit")
              fixedSeeds = new Map(sourceRolesByOntology);
          }
          if (
            previousPass &&
            [...sourceRolesByOntology].every(([ontology, roles]) =>
              equalRoles(previousPass.get(ontology), roles),
            )
          )
            break;
          previousPass = new Map(sourceRolesByOntology);
        }
      }
      for (const [entry, { declarations }] of reconstructionInputs) {
        const transaction = new ParseTransaction(
          this.#dataFactory,
          normalizedConfiguration,
          undefined,
          entry.builtinParser,
        );
        await entry.prepared.reconstruct(
          declarations,
          transaction,
          normalizedConfiguration.parsingMode === "preserve"
            ? [
                ...(sourceRolesByOntology.get(entry.ontology) ?? []),
                ...importedRoles(entry),
              ]
            : importedRoles(entry),
        );
        // Only the reconstructed values and source evidence survive CP 3.
        entry.prepared = undefined;
        const completed = transaction.commit(
          entry.context.format,
          entry.context.documentIRI,
          entry.builtinParser,
        );
        const imports = new StructuralSet(
          entry.ontology.getImportsDeclarations(),
        );
        const completedImports = completed.ontology.getImportsDeclarations();
        if (
          !completed.ontology
            .getOntologyID()
            .equals(entry.ontology.getOntologyID()) ||
          completedImports.size !== imports.size ||
          [...completedImports].some((declaration) => !imports.has(declaration))
        ) {
          throw new OWLOntologyStateError(
            "RDF reconstruction changed its discovered ontology identity or imports",
            {
              ontology: entry.ontology,
              operation: "loadOntologyGraph",
            },
          );
        }
        entry.completedOntology = completed.ontology;
        entry.buildBuffer = completed.buildBuffer;
        entry.context = {
          ...completed.context,
          diagnostics: [
            ...completed.context.diagnostics,
            ...entry.context.diagnostics,
          ],
        };
      }
      this.#throwIfAborted(normalizedConfiguration);
      documentPublications = session.entries.map((entry) => {
        if (normalizedConfiguration.parsingMode === "preserve") {
          entry.context.sourceStructure = createSourceStructure(
            entry.completedOntology ?? entry.ontology,
            entry.context.sourceStructure,
          );
        }
        const context = createImmutableDocumentMetadataSnapshot(entry.context);
        const ontologyState = this.#managedOntologyStates.get(entry.ontology);
        if (!ontologyState) {
          throw new OWLOntologyStateError(
            "Loaded ontology state was not retained by its manager",
            { ontology: entry.ontology, operation: "loadOntologyGraph" },
          );
        }
        const mutationDraft = ontologyState.createMutationDraft();
        if (entry.completedOntology) {
          if (entry.buildBuffer)
            mutationDraft.stageBuiltAxioms(entry.buildBuffer);
          else
            for (const axiom of entry.completedOntology.getAxioms())
              mutationDraft.stageAxiomAddition(axiom);
          for (const annotation of entry.completedOntology.getAnnotations())
            mutationDraft.stageOntologyAnnotationAddition(annotation);
          entry.completedOntology = undefined;
          entry.buildBuffer = undefined;
        }
        mutationDraft.stageDocumentMetadataReplacement(context);
        ontologyState.preflightMutation(mutationDraft);
        return { context, entry, mutationDraft, ontologyState };
      });
    } catch (error) {
      managedOntologyLoadSession.discard();
      throw error;
    }

    managedOntologyLoadSession.commit();
    for (const publication of documentPublications) {
      publication.ontologyState.commitMutation(publication.mutationDraft);
      const { ontology } = publication.entry;
      this.#loaderConfigurationsByOntologyID.set(
        ontology.getOntologyID().structuralKey(),
        normalizedConfiguration,
      );
      bindManagedOntology(
        ontology,
        () =>
          this.#readImportsClosureEntry(ontology, "readLoadedImportsClosure")
            .closure,
        (member, iri) =>
          this.#managedOntologyIndex.hasResolvedImport(member, iri),
        this,
        this.#behaviorContext.behaviorProfileDefinition,
      );
      publishSourceEvidence(
        ontology,
        publication.context.sourceStructure,
        publication.entry.sourceTrusted,
      );
    }
    const documents = Object.freeze(
      documentPublications.map(({ context, entry }) =>
        Object.freeze({ context, ontology: entry.ontology }),
      ),
    );
    const importsClosure = this.importsClosure(root);
    return Object.freeze({
      documents,
      importsClosure,
      ontology: root,
    });
  }

  #rememberExternalDocument(ontology, requested, final) {
    if (requested && !this.#externalDocumentIRIsByOntology.has(ontology)) {
      this.#externalDocumentIRIsByOntology.set(
        ontology,
        Object.freeze(
          final && final.value !== requested.value
            ? [requested, final]
            : [requested],
        ),
      );
    }
  }

  async #loadDocument(
    source,
    configuration,
    session,
    depth,
    requested,
    importingEntry,
    importIRI,
  ) {
    this.#throwIfAborted(configuration);
    if (source instanceof StringDocumentSource)
      this.#checkTextInputSize(source.getText(), configuration);

    const sourceDocumentIRI = source.getDocumentIRI?.();
    if (importingEntry && sourceDocumentIRI) {
      const index =
        session.managedOntologyIndexSession ?? this.#managedOntologyIndex;
      const existing = index.getOntologyByDocumentIRI(sourceDocumentIRI);
      if (existing) {
        // A newly resolved alias can identify an already managed import closure.
        // Its earlier external members require the same current grants as an early hit.
        const owner = this.#registrations.get(existing);
        const approved = await this.#authorizeImportedOntology(
          existing,
          importIRI,
          importingEntry,
          configuration,
          index,
        );
        this.#rememberExternalDocument(existing, requested, sourceDocumentIRI);
        return session.managedOntologyIndexSession
          ? existing
          : { ontology: existing, approved, owner };
      }
    }
    if (!session.managedOntologyIndexSession)
      return this.#loadPublishedDocument(
        source,
        configuration,
        session,
        depth,
        requested,
      );

    const committed = await this.#parseDocument(source, configuration);
    this.#managedOntologyStates.set(
      committed.ontology,
      committed.ontologyState,
    );
    session.managedOntologyIndexSession.stageOntology(committed.ontology, {
      documentIRI: sourceDocumentIRI,
    });
    this.#rememberExternalDocument(
      committed.ontology,
      requested,
      sourceDocumentIRI,
    );

    const entry = {
      context: committed.context,
      builtinParser: committed.builtinParser,
      ontology: committed.ontology,
      prepared: committed.prepared,
      sourceTrusted: committed.sourceTrusted,
    };
    session.entries.push(entry);
    session.entriesByOntology.set(entry.ontology, entry);

    for (const declaration of committed.ontology.getImportsDeclarations()) {
      await this.#loadImport(
        declaration.iri,
        entry,
        configuration,
        session,
        depth,
      );
    }
    return committed.ontology;
  }

  async #loadImport(importIRI, importingEntry, configuration, session, depth) {
    // Raw document lookup can change as a side effect of loading a mapped
    // child. Only a binding operation on this import key supersedes it.
    const key = importIRI.value;
    let flight;
    if (!session.managedOntologyIndexSession) {
      flight = this.#resolving.get(key);
      if (!flight)
        this.#resolving.set(key, (flight = { count: 0, version: 0 }));
      flight.count++;
    }
    const version = flight?.version;
    const selection =
      flight && session.orderedPublication ? { version } : undefined;
    let result;
    try {
      result = await this.#resolveImportEvent(
        importIRI,
        importingEntry,
        configuration,
        session,
        depth,
        selection,
      );
    } finally {
      if (selection && flight.selection === selection) {
        flight.selection = undefined;
        this.#importDeclarationsRevision++;
      }
      if (flight && --flight.count === 0) this.#resolving.delete(key);
    }
    if (!result) return { iri: importIRI, outcome: "missing" };
    const { target, retained, dependencies, owner, approved, rechecks } =
      result;
    const changed = flight?.version !== version;
    if (session.orderedPublication && owner?.state === "withdrawn") {
      if (!changed && owner.document !== undefined)
        this.#rememberRetry(key, owner.document);
      return { iri: importIRI, outcome: "superseded" };
    }
    if (
      !session.managedOntologyIndexSession &&
      ((changed && flight.target !== target) ||
        (result.selectedDocument &&
          this.#managedOntologyIndex.getOntologyByDocumentIRI(
            result.selectedDocument,
          ) !== target) ||
        ((changed ||
          (retained && !result.selectedDocument && !result.retainedOwner)) &&
          this.#resolveJavaImport(importIRI) !== target) ||
        this.#managedOntologyIndex.getOntologyByID(target.getOntologyID()) !==
          target)
    )
      return { iri: importIRI, outcome: "superseded" };
    if (!retained)
      this.#recordLoadedImport(
        session,
        importingEntry.ontology,
        target,
        importIRI,
      );
    else if (result.selectedDocument || result.retainedOwner)
      this.#installBinding(importIRI, target, true);
    const registration = this.#registrations.get(target);
    return {
      target,
      approved,
      dependencies,
      rechecks,
      iri: importIRI,
      document:
        registration?.document ??
        readOntologySnapshot(target).documentMetadata?.documentIRI?.value,
      outcome: registration ? "active" : dependencies ? "loaded" : "reused",
    };
  }

  async #resolveImportEvent(
    importIRI,
    importingEntry,
    configuration,
    session,
    depth,
    selection,
  ) {
    const index =
      session.managedOntologyIndexSession ?? this.#managedOntologyIndex;
    const reuse = async (target, retained = false) => {
      const owner = this.#registrations.get(target);
      const current = this.#resolving.get(importIRI.value);
      const selected = current?.selection;
      // A different reader may have retained only the provisional ID.
      // Prove the ID names this registration before it can be renamed.
      const retainedID =
        session.orderedPublication && retained && owner
          ? this.#retainedImports.get(importIRI.value)?.id
          : undefined;
      const retainedOwner =
        retainedID && index.getOntologyByID(retainedID) === target
          ? owner
          : undefined;
      // Capture the document used for this check. Its selecting request
      // may finish before our independent authorization returns.
      const selectedDocument =
        session.orderedPublication &&
        retained &&
        selected &&
        selected.version === current.version &&
        index.getOntologyByDocumentIRI(selected.document) === target
          ? selected.document
          : undefined;
      const approved = await this.#authorizeImportedOntology(
        target,
        importIRI,
        importingEntry,
        configuration,
        index,
      );
      return {
        target,
        approved,
        retained,
        owner,
        selectedDocument,
        retainedOwner,
      };
    };
    let importedOntology = index.getOntologyByIRI(
      importIRI,
      this.#behaviorContext.behaviorProfileDefinition.ontologyIdentityPolicy,
    );
    if (importedOntology) return reuse(importedOntology);

    if (!session.managedOntologyIndexSession) {
      if (this.#requestedImportIRIs.has(importIRI.value)) {
        // Java skips another acquisition, but its retained-ID closure can still
        // expose earlier content. Recheck authority without changing lookup order.
        const retainedOntology = this.#resolveJavaImport(importIRI);
        if (!retainedOntology) return;
        return reuse(retainedOntology, true);
      }
      this.#requestedImportIRIs.add(importIRI.value);
    }

    const documentIRI = this.#mapDocumentIRI(importIRI);
    // A recursive request can see this document before the outer edge
    // commits. Selection conveys no grant and never waits on the outer load.
    if (selection) {
      selection.document = documentIRI;
      this.#resolving.get(importIRI.value).selection = selection;
      this.#importDeclarationsRevision++;
    }
    importedOntology = index.getOntologyByDocumentIRI(documentIRI);
    if (importedOntology) return reuse(importedOntology);
    session.importCount += 1;
    if (session.importCount > configuration.maxImportCount) {
      throw new ResourceLimitError("The ontology import limit was exceeded", {
        limit: configuration.maxImportCount,
        observed: session.importCount,
        resource: "maxImportCount",
      });
    }
    if (depth + 1 > configuration.maxImportDepth) {
      throw new ResourceLimitError(
        "The ontology import depth limit was exceeded",
        {
          limit: configuration.maxImportDepth,
          observed: depth + 1,
          resource: "maxImportDepth",
        },
      );
    }
    if (!configuration.remoteImports && isHttpIRI(documentIRI)) {
      return this.#handleMissingImport(
        new MissingImportError(
          "Remote ontology imports are disabled by configuration",
          { documentIRI, importIRI },
        ),
        importingEntry,
        configuration,
      );
    }
    if (!this.#documentLoader?.load) {
      return this.#handleMissingImport(
        new MissingImportError(
          "No ontology document loader can resolve the import",
          { documentIRI, importIRI },
        ),
        importingEntry,
        configuration,
      );
    }

    let loaded;
    try {
      const requestContext = Object.freeze({
        config: configuration,
        purpose: "ontology-import",
        preferByteSource: true,
        importIRI,
        importingDocumentIRI: importingEntry.context.documentIRI,
        signal: configuration.signal,
      });
      loaded = await loadAuthorizedDocument(
        this.#documentLoader,
        documentIRI,
        requestContext,
      );
    } catch (error) {
      if (configuration.signal?.aborted) {
        this.#throwIfAborted(configuration);
      }
      if (error?.name === "AbortError") {
        throw error;
      }
      if (
        error instanceof ResourceLimitError ||
        error instanceof SecurityPolicyError ||
        error instanceof UnloadableImportError
      ) {
        throw error;
      }
      if (error instanceof MissingImportError) {
        return this.#handleMissingImport(error, importingEntry, configuration);
      }
      throw new UnloadableImportError(
        "The ontology document loader failed while resolving an import",
        { cause: error, documentIRI, importIRI },
      );
    }
    this.#throwIfAborted(configuration);
    if (loaded === undefined || loaded === null) {
      return this.#handleMissingImport(
        new MissingImportError(
          "The ontology document loader did not resolve the import",
          { documentIRI, importIRI },
        ),
        importingEntry,
        configuration,
      );
    }

    let importedSource;
    try {
      importedSource = normalizeSource(loaded, documentIRI, configuration);
    } catch (error) {
      if (error instanceof ResourceLimitError) throw error;
      throw new UnloadableImportError(
        "The ontology document loader returned an unreadable source",
        { cause: error, documentIRI, importIRI },
      );
    }
    const resolvedDocument = importedSource.getDocumentIRI?.();
    if (
      selection &&
      resolvedDocument &&
      resolvedDocument.value !== selection.document.value
    ) {
      selection.document = resolvedDocument;
      this.#importDeclarationsRevision++;
    }
    const loadedDocument = await this.#loadDocument(
      importedSource,
      configuration,
      session,
      depth + 1,
      documentIRI,
      importingEntry,
      importIRI,
    );
    if (session.managedOntologyIndexSession) return { target: loadedDocument };
    const {
      ontology: target,
      owner,
      approved,
      dependencies,
      rechecks,
    } = loadedDocument;
    return { target, approved, dependencies, rechecks, owner };
  }

  async #authorizeImportedOntology(
    ontology,
    importIRI,
    importingEntry,
    configuration,
    index,
  ) {
    const context = Object.freeze({
      config: configuration,
      purpose: "ontology-import",
      importIRI,
      importingDocumentIRI: importingEntry.context.documentIRI,
      signal: configuration.signal,
    });
    const retained =
      this.#behaviorContext.behaviorProfileDefinition.ontologyLoadingPolicy
        .importResolution === "retained-id"
        ? this.#readImportsClosureEntry(ontology, "authorizeImportedOntology")
        : undefined;
    const importsClosure =
      retained?.closure ?? index.getImportsClosure(ontology);
    const scope = documentAcquisitionScope(configuration, [
      configuration.signal,
    ]);
    try {
      // This exact closure was selected before the first authorization
      // callback. No replacement member inherits any of these checks.
      const authorized = retained?.closureSet;
      for (const member of importsClosure) {
        for (const documentIRI of this.#externalDocumentIRIsByOntology.get(
          member,
        ) ?? []) {
          await scope.run(() =>
            assertDocumentLoaderAuthorization(
              this.#documentLoader,
              documentIRI,
              context,
            ),
          );
        }
      }
      return authorized;
    } finally {
      scope.close();
    }
  }

  #recordLoadedImport(session, ontology, importedOntology, importIRI) {
    const indexSession =
      session.managedOntologyIndexSession ??
      this.#managedOntologyIndex.beginLoadSession();
    indexSession.stageDirectImport(ontology, importedOntology, importIRI);
    if (!session.managedOntologyIndexSession) {
      indexSession.commit();
      this.#installBinding(
        importIRI,
        importedOntology,
        session.orderedPublication,
      );
    }
  }
  #bindingChanged(iri, target) {
    const flight = this.#resolving.get(iri);
    if (flight) {
      flight.version++;
      flight.target = target;
    }
  }
  #retainImport(key, member) {
    this.#retainedImports.set(key, {
      id: member.getOntologyID(),
      member: new WeakRef(member),
    });
  }
  #installBinding(importIRI, importedOntology, ordered) {
    const registration = this.#registrations.get(importedOntology);
    const owner = (ordered ?? registration?.ordered) ? registration : undefined;
    if (
      !registration &&
      !this.#bindingOwners.has(importIRI.value) &&
      this.#retainedImports.get(importIRI.value)?.id ===
        importedOntology.getOntologyID() &&
      this.#retainedImports.get(importIRI.value)?.member.deref() ===
        importedOntology
    )
      return;
    if (
      registration &&
      this.#bindingOwners.get(importIRI.value) === registration
    )
      return;
    this.#bindingChanged(importIRI.value, importedOntology);
    this.#forgetDeferredBinding(importIRI.value);
    this.#retainImport(importIRI.value, importedOntology);
    // A back edge can resolve the actual document while its final ID is
    // still deferred. Remember only edges to that active registration.
    if (owner) {
      owner.keys.add(importIRI.value);
      this.#bindingOwners.set(importIRI.value, owner);
    }
    this.#importDeclarationsRevision += 1;
  }

  #forgetDeferredBinding(iri) {
    const owner = this.#bindingOwners.get(iri);
    if (!owner) return;
    this.#bindingOwners.delete(iri);
    owner.keys.delete(iri);
    if (!owner.keys.size && this.#retryEdges.get(owner.document) === owner)
      this.#retryEdges.delete(owner.document);
  }

  #rememberRetry(iri, document) {
    let retry = this.#retryEdges.get(document);
    if (!retry)
      this.#retryEdges.set(
        document,
        (retry = { document, state: "withdrawn", keys: new Set() }),
      );
    retry.keys.add(iri);
    this.#bindingOwners.set(iri, retry);
    this.#bindingChanged(iri);
    this.#importDeclarationsRevision++;
  }

  #finishRegistration(ontology, published) {
    const active = this.#registrations.get(ontology);
    if (!active) return;
    active.state = published ? "published" : "withdrawn";
    active.member = undefined;
    this.#registrations.delete(ontology);
    this.#importDeclarationsRevision++;
    // Only keys still owned by this exact binding can move. A later
    // successful lookup may already have superseded the provisional ID.
    const retry = this.#retryEdges.get(active.document);
    if (published) {
      for (const binding of [active, retry]) {
        if (!binding) continue;
        for (const iri of binding.keys) {
          if (this.#bindingOwners.get(iri) !== binding) continue;
          this.#bindingChanged(iri, ontology);
          this.#bindingOwners.delete(iri);
          this.#retainImport(iri, ontology);
          this.#importDeclarationsRevision++;
        }
      }
      this.#retryEdges.delete(active.document);
      return;
    }
    // Keep only the resolved document name and its unresolved alias keys.
    // No failed ontology, transient ID, graph or authorization survives.
    for (const iri of active.keys) {
      if (this.#bindingOwners.get(iri) !== active) continue;
      this.#bindingChanged(iri);
      this.#retainedImports.delete(iri);
      this.#importDeclarationsRevision++;
      if (active.document === undefined) this.#bindingOwners.delete(iri);
      else if (retry) {
        retry.keys.add(iri);
        this.#bindingOwners.set(iri, retry);
      } else this.#retryEdges.set(active.document, active);
    }
  }

  #hasJavaOntologyIdConflict(ontology, ontologyID) {
    const occupied = this.#managedOntologyIndex.getOntologyByID(ontologyID);
    if (!occupied || occupied === ontology) return false;
    const sourceAxioms = ontology.getAxioms();
    return (
      occupied.getAxiomCount() !== sourceAxioms.size ||
      [...sourceAxioms].some((axiom) => !occupied.containsAxiom(axiom))
    );
  }

  /** Java exposes the document while its parser resolves imports. A failed
   * document is withdrawn, without withdrawing imports that completed earlier.
   */
  async #loadPublishedDocument(
    source,
    configuration,
    session,
    depth,
    requested,
  ) {
    const documentIRI = source.getDocumentIRI?.();
    let publication;
    let ownAllocations = 0;
    const committed = await this.#parseDocument(
      source,
      configuration,
      (batchAxioms = false) => {
        const managedOntology = createManagerOwnedOWLOntology({
          ontologyID: this.#dataFactory.getOWLOntologyID(),
        });
        const { ontology, ontologyState } = managedOntology;
        this.#managedOntologyIndex.registerOntology(ontology, { documentIRI });

        this.#registrations.set(ontology, {
          state: "active",
          ordered: session.orderedPublication,
          member: ontology,
          document: documentIRI?.value,
          keys: new Set(),
        });
        this.#rememberExternalDocument(ontology, requested, documentIRI);
        this.#managedOntologyStates.set(ontology, ontologyState);
        bindManagedOntology(
          ontology,
          () =>
            this.#readImportsClosureEntry(ontology, "readLoadedImportsClosure")
              .closure,
          (_member, iri) => Boolean(this.#resolveJavaImport(iri)),
          this,
          this.#behaviorContext.behaviorProfileDefinition,
        );
        const entry = {
          ontology,
          context: { documentIRI, diagnostics: [] },
          dependencies: new Map(),
        };
        let pendingDraft;
        const flush = () => {
          if (!pendingDraft) return;
          const draft = pendingDraft;
          pendingDraft = undefined;
          ontologyState.preflightMutation(draft);
          ontologyState.commitMutation(draft);
        };
        const mutate = (edit, value) => {
          flush();
          const draft = ontologyState.createMutationDraft();
          draft[edit](value);
          ontologyState.preflightMutation(draft);
          ontologyState.commitMutation(draft);
        };
        let javaHistory,
          authoredImports,
          visible,
          prefix,
          importedAllocations = 0;
        publication = {
          managedOntology,
          observeJavaImports: ({ imports }) => {
            authoredImports = imports;
            if (imports.size) prefix = new ImportAllocationPrefix();
            visible = new Set([ontology]);
            const start = session.javaAllocations;
            javaHistory = {
              start,
              imports: new Map(),
              complete: (count) => {
                session.javaAllocations = start + count;
                ownAllocations = count - importedAllocations;
              },
            };
            return javaHistory;
          },
          flush,
          addAxiom: batchAxioms
            ? (axiom) => {
                pendingDraft ??= ontologyState.createMutationDraft();
                pendingDraft.stageAxiomAddition(axiom);
              }
            : (axiom) => mutate("stageAxiomAddition", axiom),
          addBuiltAxioms: (buffer) => mutate("stageBuiltAxioms", buffer),
          addAnnotation: (annotation) =>
            mutate("stageOntologyAnnotationAddition", annotation),
          addImport: async (declaration) => {
            mutate("stageImportAddition", declaration);
            this.#importDeclarationsRevision += 1;
            const iri = declaration.iri.value;
            const occurrence = authoredImports?.get(iri);
            if (occurrence)
              session.javaAllocations += await prefix.advance(occurrence, () =>
                this.#throwIfAborted(configuration),
              );
            const start = session.javaAllocations;
            const before = session.entries.length;
            try {
              const result = await this.#loadImport(
                declaration.iri,
                entry,
                configuration,
                session,
                depth,
              );
              // Keep a discovery miss even when the publication transaction
              // independently authorizes a retained fallback for this IRI.
              if (javaHistory && !occurrence)
                (entry.rechecks ??= new Map()).set(iri, result);
              else entry.dependencies.set(iri, result);
              if (occurrence) {
                const members = await this.#admittedMembers(
                  result,
                  visible,
                  configuration,
                  (session.grantProofs ??= new WeakMap()),
                );
                const count = session.javaAllocations - start;
                importedAllocations += count;
                prefix.include(members);
                javaHistory.imports.set(
                  iri,
                  Object.freeze({
                    position: occurrence.position,
                    start,
                    target: result.target,
                    members,
                    document: result.document,
                    outcome: result.outcome,
                    loaded: session.entries.length > before,
                    count,
                  }),
                );
                if (javaHistory.imports.size === authoredImports.size)
                  authoredImports = undefined;
              }
            } catch (error) {
              if (session.orderedPublication)
                publication.dependencyFailure = { error };
              throw error;
            }
          },
          setOntologyID: (
            ontologyID,
            rdfHeaderCandidates,
            originalID = ontologyID,
          ) => {
            flush();
            // Native fallback ordering among several candidates is unspecified.
            // If every candidate would collide, the root must fail either way.
            if (rdfHeaderCandidates?.length > 1) {
              if (
                rdfHeaderCandidates.every((candidate) =>
                  this.#hasJavaOntologyIdConflict(ontology, candidate),
                )
              )
                throw new OWLOntologyStateError(
                  "All RDF ontology identity candidates already exist",
                  {
                    ontology,
                    ontologyIDs: rdfHeaderCandidates,
                    operation: "loadOntologyDocument",
                    reason: "RDF_HEADER_ID_COLLISION",
                  },
                );
              const original =
                this.#managedOntologyIndex.getOntologyByID(originalID);
              if (original && original !== ontology)
                return ontology.getOntologyID();
              // A direct reader can choose the first surviving candidate.
              // Document publication cannot displace an existing registration,
              // even when that candidate has an identical local axiom set.
              ontologyID = originalID;
            }
            this.#commitAtomicChanges(
              [
                {
                  kind: "SET_ONTOLOGY_ID",
                  ontology,
                  originalOntologyID: ontology.getOntologyID(),
                  newOntologyID: ontologyID,
                },
              ],
              "loadOntologyDocument",
            );
            return ontology.getOntologyID();
          },
          discard: () => {
            this.#finishRegistration(ontology, false);
            if (pendingDraft) {
              try {
                ontologyState.discardMutation(pendingDraft);
              } catch {
                // Draft already closed before discard.
              }
              pendingDraft = undefined;
            }
            this.#managedOntologyIndex.unregisterOntology(ontology);
          },
          entry,
        };
        return publication;
      },
    );
    try {
      if (committed.prepared) {
        const declarations = new StructuralSet();
        if (!committed.prepared.javaPrepared)
          for (const member of this.importsClosure(committed.ontology)) {
            if (member === committed.ontology) continue;
            for (const axiom of member.getAxioms())
              if (axiom.kind === OWLObjectKind.DECLARATION_AXIOM)
                declarations.add(axiom.entity);
          }
        const reconstructed = new ParseTransaction(
          this.#dataFactory,
          configuration,
          publication,
          committed.builtinParser,
        );
        await committed.prepared.reconstruct(
          declarations,
          reconstructed,
          undefined,
          this.#javaImportSignature(committed.prepared.javaHistory),
        );
        committed.prepared = undefined;
        committed.context = reconstructed.commit(
          committed.context.format,
          documentIRI,
        ).context;
      }
      const context = createImmutableDocumentMetadataSnapshot({
        ...committed.context,
        diagnostics: [
          ...committed.context.diagnostics,
          ...publication.entry.context.diagnostics,
        ],
      });
      const draft = committed.ontologyState.createMutationDraft();
      draft.stageDocumentMetadataReplacement(context);
      committed.ontologyState.preflightMutation(draft);
      committed.ontologyState.commitMutation(draft);
      this.#loaderConfigurationsByOntologyID.set(
        committed.ontology.getOntologyID().structuralKey(),
        configuration,
      );
      publishSourceEvidence(
        committed.ontology,
        context.sourceStructure,
        committed.sourceTrusted,
      );
      this.#finishRegistration(committed.ontology, true);
      session.entries.push({ ontology: committed.ontology, context });
      this.#javaPublishedAllocations += ownAllocations;
      return {
        ontology: committed.ontology,
        dependencies: publication.entry.dependencies,
        rechecks: publication.entry.rechecks,
      };
    } catch (error) {
      committed.prepared?.dispose?.();
      publication.discard();
      throw error;
    }
  }

  #handleMissingImport(error, importingEntry, configuration) {
    if (configuration.missingImportHandling === "diagnostic") {
      importingEntry.context.diagnostics.push(
        freezeDiagnostic({
          code: error.code,
          documentIRI: error.documentIRI,
          importIRI: error.importIRI,
          message: error.message,
          severity: "warning",
        }),
      );
      return undefined;
    }
    throw error;
  }

  #mapDocumentIRI(importIRI) {
    for (const mapper of this.#iriMappers) {
      const mapped = mapper.getDocumentIRI(importIRI);
      if (mapped !== undefined && mapped !== null) {
        return IRI.create(mapped);
      }
    }
    return importIRI;
  }

  #applySingleAxiomChange(isAdd, ontology, axiom, operation) {
    const sequential =
      this.#behaviorContext.behaviorProfileDefinition.ontologyChangePolicy
        .publication === "sequential";
    let ontologyState;
    if (isAdd && !sequential) {
      ontologyState = this.#requireManagedOntologyState(ontology, operation);
      requireAxiom(axiom, { index: 0, name: "axioms[0]", operation });
    } else {
      if (isAdd) {
        requireAxiom(axiom, { index: 0, name: "axioms[0]", operation });
      }
      validateStructuralChangeTarget(
        isAdd ? "ADD_AXIOM" : "REMOVE_AXIOM",
        ontology,
        axiom,
      );
      const owner = readOntologyOwner(ontology);
      if (
        owner &&
        owner.#behaviorContext.behaviorProfileDefinition !==
          this.#behaviorContext.behaviorProfileDefinition
      ) {
        throw new TypeError("Ontology mutation behavior profiles must match");
      }
      ontologyState = this.#requireManagedOntologyState(ontology, operation);
      if (
        sequential &&
        isAdd &&
        this.#loaderConfigurationsByOntologyID.size > 0 &&
        ANNOTATION_AXIOM_KINDS.has(axiom.kind) &&
        this.#loaderConfigurationsByOntologyID
          .get(ontology.getOntologyID().structuralKey())
          ?.isLoadAnnotationAxioms() === false
      ) {
        return ChangeApplied.UNSUCCESSFULLY;
      }
    }
    const draft = ontologyState.createMutationDraft();
    const touched = isAdd
      ? draft.stageAxiomAddition(axiom)
      : draft.stageAxiomRemoval(axiom);
    if (!touched) {
      ontologyState.discardMutation(draft);
      return sequential ? ChangeApplied.NO_OPERATION : false;
    }
    ontologyState.preflightMutation(draft);
    const committed = ontologyState.commitMutation(draft);
    if (!sequential) return committed;
    return committed ? ChangeApplied.SUCCESSFULLY : ChangeApplied.NO_OPERATION;
  }

  #addAxiomIterable(ontology, axioms, operation) {
    if (
      this.#behaviorContext.behaviorProfileDefinition.ontologyChangePolicy
        .publication === "sequential"
    ) {
      const values = materializeAxiomIterable(axioms, { operation });
      return this.#applyChangeIterable(
        values.map((axiom) => new AddAxiom(ontology, axiom)),
        operation,
      );
    }
    const ontologyState = this.#requireManagedOntologyState(
      ontology,
      operation,
    );
    const materializedAxioms = materializeAxiomIterable(axioms, {
      operation,
    });
    const mutationDraft = ontologyState.createMutationDraft();
    for (const axiom of materializedAxioms) {
      mutationDraft.stageAxiomAddition(axiom);
    }
    ontologyState.preflightMutation(mutationDraft);
    return ontologyState.commitMutation(mutationDraft);
  }

  #applyChangeIterable(changes, operation) {
    const materializedChanges = materializeOntologyChanges(changes, operation);
    // Profile compatibility is an admission condition, before Java's sequential
    // failure semantics can publish any member of a mixed-profile batch.
    for (const { ontology } of materializedChanges) {
      const owner = readOntologyOwner(ontology);
      if (
        owner &&
        owner.#behaviorContext.behaviorProfileDefinition !==
          this.#behaviorContext.behaviorProfileDefinition
      )
        throw new TypeError("Ontology mutation behavior profiles must match");
    }
    if (
      this.#behaviorContext.behaviorProfileDefinition.ontologyChangePolicy
        .publication === "sequential"
    )
      return this.#applySequentialChanges(materializedChanges, operation);
    return this.#commitAtomicChanges(materializedChanges, operation);
  }

  #isAnnotationAdditionFiltered(descriptor) {
    return (
      this.#loaderConfigurationsByOntologyID.size > 0 &&
      descriptor.kind === "ADD_AXIOM" &&
      ANNOTATION_AXIOM_KINDS.has(descriptor.value.kind) &&
      this.#loaderConfigurationsByOntologyID
        .get(descriptor.ontology.getOntologyID().structuralKey())
        ?.isLoadAnnotationAxioms() === false
    );
  }

  /** Java sequential publication. Consecutive axiom/annotation edits share one
   * draft per ontology so a batch is not O(N^2) in snapshot copies; every
   * staged edit is published before any identity/import change, rollback, or
   * rethrown exception, so observable partial-application semantics match
   * one-commit-per-change publication.
   */
  #applySequentialChanges(descriptors, operation) {
    const enacted = [];
    const stagedDrafts = new Map();
    const flushStagedDrafts = () => {
      if (stagedDrafts.size === 0) return;
      const drafts = [...stagedDrafts.values()];
      stagedDrafts.clear();
      for (const { mutationDraft, ontologyState } of drafts)
        ontologyState.preflightMutation(mutationDraft);
      for (const { mutationDraft, ontologyState } of drafts)
        ontologyState.assertPreparedMutationIsCurrent(mutationDraft);
      for (const { mutationDraft, ontologyState } of drafts)
        ontologyState.commitMutation(mutationDraft);
    };
    const stageSimpleDescriptor = (descriptor, ontologyState) => {
      let entry = stagedDrafts.get(descriptor.ontology);
      if (!entry) {
        entry = {
          mutationDraft: ontologyState.createMutationDraft(),
          ontologyState,
        };
        stagedDrafts.set(descriptor.ontology, entry);
      }
      const { mutationDraft } = entry;
      switch (descriptor.kind) {
        case "ADD_AXIOM":
          return mutationDraft.stageAxiomAddition(descriptor.value);
        case "REMOVE_AXIOM":
          return mutationDraft.stageAxiomRemoval(descriptor.value);
        case "ADD_ONTOLOGY_ANNOTATION":
          return mutationDraft.stageOntologyAnnotationAddition(
            descriptor.annotation,
          );
        case "REMOVE_ONTOLOGY_ANNOTATION":
          return mutationDraft.stageOntologyAnnotationRemoval(descriptor.value);
        default:
          return undefined;
      }
    };
    const isSimple = ({ kind }) =>
      kind === "ADD_AXIOM" ||
      kind === "REMOVE_AXIOM" ||
      kind === "ADD_ONTOLOGY_ANNOTATION" ||
      kind === "REMOVE_ONTOLOGY_ANNOTATION";

    try {
      for (const descriptor of descriptors) {
        const ontologyState = this.#requireManagedOntologyState(
          descriptor.ontology,
          operation,
          { change: descriptor.change, index: descriptor.index },
        );
        if (this.#isAnnotationAdditionFiltered(descriptor)) {
          flushStagedDrafts();
          // Recorded Java outcome: inverses are enacted in encounter order.
          // Exceptions, unlike an unsuccessful result, retain prior publication.
          for (const previous of enacted) {
            const inverse = reverseChangeDescriptor(previous);
            if (this.#isAnnotationAdditionFiltered(inverse))
              throw new OWLOntologyStateError(
                "An inverse ontology change was rejected",
                { ontology: inverse.ontology, operation },
              );
            if (isSimple(inverse)) {
              stageSimpleDescriptor(
                inverse,
                this.#requireManagedOntologyState(inverse.ontology, operation, {
                  change: inverse.change,
                  index: inverse.index,
                }),
              );
            } else {
              flushStagedDrafts();
              this.#commitAtomicChanges([inverse], operation, true);
            }
          }
          flushStagedDrafts();
          return ChangeApplied.UNSUCCESSFULLY;
        }
        if (isSimple(descriptor)) {
          if (stageSimpleDescriptor(descriptor, ontologyState))
            enacted.push(descriptor);
          continue;
        }
        flushStagedDrafts();
        if (this.#commitAtomicChanges([descriptor], operation, true))
          enacted.push(descriptor);
      }
      flushStagedDrafts();
    } catch (error) {
      // Java retains every change enacted before the exception.
      flushStagedDrafts();
      throw error;
    }
    return enacted.length
      ? ChangeApplied.SUCCESSFULLY
      : ChangeApplied.NO_OPERATION;
  }

  #commitAtomicChanges(
    materializedChanges,
    operation,
    usesJavaIndexSemantics = false,
  ) {
    const ontologyStates = new Map();
    for (const descriptor of materializedChanges) {
      if (!ontologyStates.has(descriptor.ontology)) {
        ontologyStates.set(
          descriptor.ontology,
          this.#requireManagedOntologyState(descriptor.ontology, operation, {
            change: descriptor.change,
            index: descriptor.index,
          }),
        );
      }
    }

    const identityMutation = materializedChanges.some(({ kind }) =>
      ["SET_ONTOLOGY_ID", "ADD_IMPORT", "REMOVE_IMPORT"].includes(kind),
    )
      ? this.#managedOntologyIndex.beginOntologyMutation()
      : undefined;
    const ontologyMutations = new Map(
      [...ontologyStates].map(([ontology, ontologyState]) => [
        ontology,
        Object.freeze({
          mutationDraft: ontologyState.createMutationDraft(),
          ontologyState,
        }),
      ]),
    );

    let changesState = false;
    const importParticipants = new Set();
    try {
      for (const descriptor of materializedChanges) {
        const { mutationDraft } = ontologyMutations.get(descriptor.ontology);
        if (descriptor.kind === "ADD_ONTOLOGY_ANNOTATION") {
          mutationDraft.stageOntologyAnnotationAddition(descriptor.annotation);
          continue;
        }

        const structuralEdits = {
          ADD_AXIOM: "stageAxiomAddition",
          REMOVE_AXIOM: "stageAxiomRemoval",
          ADD_IMPORT: "stageImportAddition",
          REMOVE_IMPORT: "stageImportRemoval",
          REMOVE_ONTOLOGY_ANNOTATION: "stageOntologyAnnotationRemoval",
        };
        const edit = structuralEdits[descriptor.kind];
        if (edit) {
          mutationDraft[edit](descriptor.value);
          if (
            descriptor.kind === "ADD_IMPORT" ||
            descriptor.kind === "REMOVE_IMPORT"
          )
            importParticipants.add(descriptor.ontology);
          continue;
        }

        const currentOntologyID = mutationDraft.getStagedOntologyID();
        mutationDraft.stageOntologyIDReplacement(descriptor.newOntologyID);
        if (usesJavaIndexSemantics) {
          if (
            this.#hasJavaOntologyIdConflict(
              descriptor.ontology,
              descriptor.newOntologyID,
            )
          )
            throw new OWLOntologyStateError(
              "An ontology with this ID already exists",
              {
                ontology: descriptor.ontology,
                ontologyID: descriptor.newOntologyID,
                operation,
              },
            );
          identityMutation.stageOntologyAliasReplacement(
            descriptor.originalOntologyID,
            descriptor.newOntologyID,
            { change: descriptor.change, index: descriptor.index, operation },
          );
        } else
          identityMutation.stageOntologyIDReplacement(
            descriptor.ontology,
            currentOntologyID,
            descriptor.newOntologyID,
            {
              change: descriptor.change,
              index: descriptor.index,
              operation,
            },
          );
      }

      // Resolve declarations only against final staged aliases and loaded documents.
      // Mapping may invoke caller code, so it precedes every final revision check.
      for (const ontology of importParticipants) {
        if (
          usesJavaIndexSemantics &&
          !this.#managedOntologyIndex.hasOntology(ontology)
        )
          continue;
        const declarations = ontologyMutations
          .get(ontology)
          .mutationDraft.getStagedImportsDeclarations();
        const original = new StructuralSet(
          readOntologySnapshot(ontology).authoredImportDeclarations,
        );
        if (
          original.size === declarations.length &&
          declarations.every((declaration) => original.has(declaration))
        )
          continue;
        identityMutation.stageImportsReplacement(
          ontology,
          declarations.map((declaration) => ({
            iri: declaration.iri,
            documentIRI: usesJavaIndexSemantics
              ? declaration.iri
              : this.#mapDocumentIRI(declaration.iri),
          })),
          this.#behaviorContext.behaviorProfileDefinition
            .ontologyIdentityPolicy,
        );
      }

      for (const {
        mutationDraft,
        ontologyState,
      } of ontologyMutations.values()) {
        const preflight = ontologyState.preflightMutation(mutationDraft);
        changesState = preflight.changesState || changesState;
      }
      if (identityMutation) {
        const preflight = identityMutation.preflight();
        changesState = preflight.changesState || changesState;
      }

      // Snapshot preparation can invoke public structural iterators. Recheck
      // every participant together after all such observable work, then publish
      // without another caller-controlled operation between these checks and
      // the private state swaps below.
      for (const {
        mutationDraft,
        ontologyState,
      } of ontologyMutations.values()) {
        ontologyState.assertPreparedMutationIsCurrent(mutationDraft);
      }
      identityMutation?.assertPreparedMutationIsCurrent();
    } catch (error) {
      for (const {
        mutationDraft,
        ontologyState,
      } of ontologyMutations.values()) {
        ontologyState.discardMutation(mutationDraft);
      }
      identityMutation?.discard();
      throw error;
    }

    // All potentially observable validation and snapshot construction has
    // completed. These commits only swap prepared private state, so no caller
    // can observe one ontology or alias set without the others.
    identityMutation?.commit();
    for (const { mutationDraft, ontologyState } of ontologyMutations.values()) {
      ontologyState.commitMutation(mutationDraft);
    }
    if (importParticipants.size > 0) {
      this.#importDeclarationsRevision += 1;
      for (const participant of importParticipants) {
        const owner = readOntologyOwner(participant);
        if (owner && owner !== this) {
          owner.#importDeclarationsRevision += 1;
        }
      }
    }
    if (usesJavaIndexSemantics)
      for (const descriptor of materializedChanges) {
        if (descriptor.kind === "REMOVE_IMPORT") {
          this.#bindingChanged(descriptor.value.iri.value);
          this.#forgetDeferredBinding(descriptor.value.iri.value);
          this.#retainedImports.delete(descriptor.value.iri.value);
        }
        if (descriptor.kind === "ADD_IMPORT") {
          const iri = descriptor.value.iri;
          const imported =
            this.#managedOntologyIndex.getOntologyByIRI(
              iri,
              this.#behaviorContext.behaviorProfileDefinition
                .ontologyIdentityPolicy,
            ) ?? this.#managedOntologyIndex.getOntologyByDocumentIRI(iri);
          if (imported) this.#installBinding(iri, imported);
        }
      }
    return changesState;
  }

  #requireManagedOntologyState(ontology, operation, details = {}) {
    const policy =
      this.#behaviorContext.behaviorProfileDefinition.ontologyChangePolicy;
    const owner = readOntologyOwner(ontology);
    if (
      policy.permitsSameProfileForeignTargets &&
      owner?.#behaviorContext.behaviorProfileDefinition ===
        this.#behaviorContext.behaviorProfileDefinition
    ) {
      const state = owner.#managedOntologyStates.get(ontology);
      if (state) return state;
    }
    const ontologyState = this.#managedOntologyStates.get(ontology);
    if (!this.#managedOntologyIndex.hasOntology(ontology) || !ontologyState) {
      throw new OWLOntologyStateError(
        "The ontology is not managed by this manager",
        { ...details, ontology, operation },
      );
    }
    return ontologyState;
  }

  async #parseDocument(source, configuration, createPublication) {
    const sourceFormat = source.getFormat?.();
    if (sourceFormat !== undefined) {
      configuration = configuration.withFormat(sourceFormat);
    }
    const explicitFormat = configuration.format !== undefined;
    const streamed = source instanceof StreamDocumentSource;
    const { parserSelectionPolicy } =
      this.#behaviorContext.behaviorProfileDefinition;
    const sampled =
      streamed && !explicitFormat && !parserSelectionPolicy.factoryOrder;
    const detectionSource = sampled
      ? await streamTextSource(source, configuration, true)
      : source;
    const candidates = this.#registry.resolveCandidates(
      detectionSource,
      configuration,
      { sampled },
    );
    const mismatches = [];
    let bufferedText;

    for (const candidate of candidates) {
      if (!candidate.eligible) {
        continue;
      }

      const parser = candidate.descriptor.createParser({
        documentLoader: this.#documentLoader,
        ...(candidate.descriptor === rdfXmlParserDescriptor && {
          allowCompatibleRecovery: candidate.detection.result === "MATCH",
        }),
      });
      if (!parser || typeof parser.parse !== "function") {
        throw new TypeError(
          `Parser ${candidate.descriptor.id} does not implement parse()`,
        );
      }
      const isBuiltinParser = builtinDescriptors.has(candidate.descriptor);
      const publication = createPublication?.(isBuiltinParser);
      const transaction = new ParseTransaction(
        this.#dataFactory,
        configuration,
        publication,
        isBuiltinParser,
      );

      let prepared;
      try {
        // XML parsers own decoding, including the single encoding signature
        // and the order in which the parser sees valid prefix bytes.
        const readsXmlBytes =
          candidate.descriptor === owlXmlParserDescriptor ||
          candidate.descriptor === rdfXmlParserDescriptor;
        if (streamed && !readsXmlBytes)
          bufferedText ??= bufferedTextDocument(
            source,
            configuration.maxInputBytes,
          );
        const parserSource =
          (!readsXmlBytes && bufferedText) ||
          (streamed && !byteStreamDescriptors.has(candidate.descriptor)
            ? await streamTextSource(source, configuration)
            : source);
        prepared = await prepareRdfDocument(
          parser,
          parserSource,
          transaction,
          configuration,
        );
        const returnedFormat = prepared
          ? undefined
          : await parser.parse(parserSource, transaction, configuration);
        this.#throwIfAborted(configuration);
        if (returnedFormat && !transaction.getDocumentFormat()) {
          transaction.setDocumentFormat(returnedFormat);
        }
        return {
          ...transaction.commit(
            candidate.descriptor.format,
            source.getDocumentIRI?.(),
          ),
          prepared,
          builtinParser: builtinDescriptors.has(candidate.descriptor),
          sourceTrusted:
            builtinDescriptors.has(candidate.descriptor) &&
            configuration.loadAnnotationAxioms &&
            prepared?.sourceComplete !== false,
        };
      } catch (error) {
        prepared?.dispose?.();
        publication?.discard();
        this.#throwIfAborted(configuration);
        if (
          publication?.dependencyFailure &&
          Object.is(publication.dependencyFailure.error, error)
        )
          throw error;
        if (
          this.#behaviorContext.behaviorProfileDefinition.parserSelectionPolicy
            .aggregatesParserFailures &&
          error instanceof OWLParserError &&
          !(error instanceof UnsupportedConstructError)
        ) {
          mismatches.push(error);
          continue;
        }
        if (error instanceof ParserMismatchError) {
          if (explicitFormat) {
            throw error;
          }
          mismatches.push(error);
          continue;
        }
        throw error;
      }
    }

    throw new UnparsableOntologyException(mismatches);
  }

  #checkTextInputSize(text, configuration) {
    if (text.length * 3 <= configuration.maxInputBytes) return;
    const inputBytes = new TextEncoder().encode(text).byteLength;
    if (inputBytes > configuration.maxInputBytes) {
      throw new ResourceLimitError(
        "The ontology input byte limit was exceeded",
        {
          limit: configuration.maxInputBytes,
          observed: inputBytes,
          resource: "maxInputBytes",
        },
      );
    }
  }

  #throwIfAborted(configuration) {
    const { signal } = configuration;
    if (!signal?.aborted) {
      return;
    }
    throw abortReason(signal, "The ontology load was aborted");
  }
}

/** Source-preserving transform factory for genuine manager receivers only. */
export const transformFactory = (manager) =>
  createSourcePreservingDataFactory(
    OWLOntologyManager.prototype.getOWLDataFactory.call(manager),
  );
