import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  IRI,
  OWLManager,
  OWL2DLProfile,
  OWLSyntaxError,
  StringDocumentSource,
  StreamDocumentSource,
} from "../../index.js";
import { compareTraversalOutcomes } from "./java-traversal-comparison.mjs";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import { traversalProfile } from "./java-traversal-profile.mjs";
import {
  traceRdfLoads,
  verifyReader,
  verifyRetry,
} from "./java-traversal-trace.mjs";
import {
  collisionIdentity,
  managerEffects,
  loaderFacts,
  retryMatches,
  retryText,
  traceManagerIndex,
} from "./java-traversal-effects.mjs";

const behaviorProfileId = "java-owlapi-5.5.1";
const documentIRI = "urn:roles:document";
const digest = (text) => createHash("sha256").update(text).digest("hex");
const fixtureNames = new Map(traversalCases.map((f) => [digest(f.text), f.id]));
assert.equal(fixtureNames.size, traversalCases.length);

function partition(text, widths) {
  const size = Buffer.byteLength(text);
  const chunks = [];
  assert(
    widths.length && widths.every((w) => Number.isSafeInteger(w) && w > 0),
  );
  for (let i = 0; i < size;) {
    const length = Math.min(size - i, widths[chunks.length % widths.length]);
    chunks.push(length);
    i += length;
  }
  return chunks;
}

// One immutable request can supply the two JS transports and the equivalent
// default / explicit compatible configurations. Do not derive keys from results.
export function traversalInventory(fixtures, widths = [7]) {
  const entries = [];
  for (const fixture of fixtures) {
    for (const format of ["auto", fixture.format]) {
      const modes = ["default", "compatible", "noAnn"];
      if (fixture.id.startsWith("group")) modes.push("quiet", "quietNoAnn");
      for (const mode of modes) {
        const request = {
          id: fixture.id,
          text: fixture.text,
          documentIRI,
          format,
          loadAnnotationAxioms: mode !== "noAnn" && mode !== "quietNoAnn",
          preload: fixture.preload ?? [],
        };
        for (const transport of ["string", "stream"]) {
          const key = JSON.stringify([
            request.id,
            digest(request.text),
            documentIRI,
            request.preload,
            format,
            mode,
            transport,
            documentIRI, // All fixed inputs use the retrieval IRI as their base.
            transport === "stream" ? partition(request.text, widths) : [],
          ]);
          entries.push({
            request,
            mode,
            transport,
            key,
            syntax: fixture.format,
          });
        }
      }
    }
  }
  return entries;
}

const parsers = {
  auto: ["rio.RioParserImpl", "RioTurtleDocumentFormat"],
  turtle: ["rdf.turtle.parser.TurtleOntologyParser", "TurtleDocumentFormat"],
  rdfxml: ["rdf.rdfxml.parser.RDFXMLParser", "RDFXMLDocumentFormat"],
};

/** The actual parser is observed by the tracing driver. An automatic XML
 * selection in this corpus uses the native RDF/XML parser. */
export function verifyRequest(
  request,
  row,
  syntax = request.format,
  traced = true,
  includeSettings = true,
) {
  assert.equal(row.id, request.id);
  assert.equal(row.requestedDocumentIRI, request.documentIRI);
  assert.equal(row.requestedFormat, request.format);
  assert.equal(row.inputSha256, digest(request.text));
  const [parser] = parsers[syntax === "rdfxml" ? syntax : request.format];
  if (traced) {
    assert.equal(row.enteredParser, true);
    assert.equal(row.parser, "org.semanticweb.owlapi." + parser);
    assert.equal(row.attemptedParsers.at(-1), row.parser);
  } else {
    assert.equal(row.enteredParser, null);
    assert.equal(row.parser, null);
    assert.deepEqual(row.attemptedParsers, []);
  }
  if (includeSettings) verifyResultBinding(request, row, syntax);
}

export function verifyResultBinding(request, row, syntax = request.format) {
  assert.deepEqual(row.preload, request.preload);
  assert.equal(row.loadAnnotationAxioms, request.loadAnnotationAxioms);
  const [, format] = parsers[syntax === "rdfxml" ? syntax : request.format];
  if (row.failure === null)
    assert.equal(row.format, "org.semanticweb.owlapi.formats." + format);
  else assert.equal(row.format, null);
}

// Observe the values returned to each manager through the public source
// contract. Auto selection can read just a prefix on a declined attempt.
export function traversalSource(
  request,
  transport,
  widths,
  digests,
  chunks = [],
  hints = [],
  documents = [],
) {
  const options = {
    documentIRI: request.documentIRI,
    ...(request.format !== "auto" && { format: request.format }),
  };
  const Source =
    transport === "string" ? StringDocumentSource : StreamDocumentSource;
  class ObservedSource extends Source {
    getDocumentIRI() {
      const iri = super.getDocumentIRI();
      documents.push(iri?.value ?? null);
      return iri;
    }
    getFormat() {
      const format = super.getFormat();
      hints.push(format?.key ?? format ?? "auto");
      return format;
    }
  }
  if (transport === "string") {
    return new (class extends ObservedSource {
      getText() {
        const text = super.getText();
        digests.push(digest(text));
        return text;
      }
    })(request.text, options);
  }
  assert.equal(transport, "stream");
  assert(
    widths.length > 0 && widths.every((w) => Number.isSafeInteger(w) && w > 0),
  );
  const bytes = new TextEncoder().encode(request.text);
  function* open() {
    let start = 0,
      i = 0;
    while (start < bytes.length) {
      const end = start + widths[i++ % widths.length];
      yield bytes.subarray(start, end);
      start = end;
    }
  }
  return new (class extends ObservedSource {
    async *openBytes(signal) {
      const hash = createHash("sha256");
      const sizes = [];
      for await (const chunk of super.openBytes(signal)) {
        hash.update(chunk);
        sizes.push(chunk.byteLength);
        yield chunk;
      }
      digests.push(hash.digest("hex"));
      chunks.push(sizes);
    }
  })(open, options);
}

export function traversalIdentity(o, document) {
  const id = o.getOntologyID();
  return {
    ontologyIRI: id.ontologyIRI?.value ?? null,
    versionIRI: id.versionIRI?.value ?? null,
    documentIRI: document,
  };
}

const tuple = (x) => x.toStructuralTuple();
const causeMessage = (e) => e?.cause?.message ?? null;

/** Observe only the public surface. The sealed fixture set has one root
 * and, for E3, already managed named imports. No external document is read. */
async function loadManager(
  { request, mode, transport },
  widths,
  trace,
  observations,
) {
  const callbacks = [];
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId,
    documentLoader: {
      authorize(iri) {
        callbacks.push(["authorize", iri.value]);
        return false;
      },
      load(iri) {
        callbacks.push(["load", iri.value]);
        throw new Error("Unplanned document load");
      },
    },
  });
  const index = trace && traceManagerIndex(manager);
  const preloaded = request.preload.map((iri) =>
    manager.createOntology(
      manager.getOWLDataFactory().getOWLOntologyID(IRI.create(iri)),
    ),
  );
  const effects = managerEffects(manager, preloaded, request, index);
  const options =
    mode === "default"
      ? undefined
      : {
          parsingMode: "compatible",
          loadAnnotationAxioms: request.loadAnnotationAxioms,
          ...(mode.startsWith("quiet") && { collectWarnings: false }),
        };
  const reads = [];
  const chunks = [];
  const hints = [];
  const documentsRead = [];
  const input = traversalSource(
    request,
    transport,
    widths,
    reads,
    chunks,
    hints,
    documentsRead,
  );
  if (observations) {
    observations.preload = preloaded.map(
      (o) => o.getOntologyID().ontologyIRI?.value ?? null,
    );
    observations.explicitOptions = options !== undefined;
    observations.parsingMode = options?.parsingMode ?? "compatible";
    observations.collectWarnings = options?.collectWarnings ?? true;
    observations.loadAnnotationAxioms = options?.loadAnnotationAxioms ?? true;
    observations.transport =
      input instanceof StreamDocumentSource ? "stream" : "string";
  }
  trace?.start(index, preloaded, options);
  let graph;
  try {
    graph = await manager.loadOntologyGraphFromOntologyDocument(input, options);
  } catch (error) {
    trace?.refusal(error);
    const primary = callbacks.slice();
    const collision =
      error.code === "ONTOLOGY_STATE_INVALID"
        ? collisionIdentity(error, preloaded)
        : undefined;
    if (observations) observations.retry = [];
    const retrySource = { reads: [], hints: [], documentsRead: [] };
    const outcome = await effects.refusal(
      error,
      traversalSource(
        {
          text: retryText,
          documentIRI: request.documentIRI,
          format: "turtle",
        },
        "string",
        [7],
        retrySource.reads,
        [],
        retrySource.hints,
        retrySource.documentsRead,
      ),
    );
    return {
      reads,
      hints,
      documentsRead,
      retrySource,
      initialIssues: effects.initialIssues,
      chunks,
      failure: {
        collision,
        syntaxError: error instanceof OWLSyntaxError,
        name: error.name,
        code: error.code,
        line: error.line ?? null,
        column: error.column ?? null,
        reason: error.reason ?? null,
        iri: error.iri?.value ?? error.iri ?? null,
        message: error.message,
        cause: causeMessage(error),
        phase: "unobserved",
      },
      ...outcome,
      callbacks: primary,
      retryCallbacks: callbacks.slice(primary.length),
    };
  }
  const { ontology: o, documents } = graph;
  const context = documents?.find((d) => d.ontology === o)?.context;
  const format = manager.getOntologyFormat(o);
  const profile = await new OWL2DLProfile({ behaviorProfileId }).checkOntology(
    o,
  );
  const root = traversalIdentity(o, context?.documentIRI?.value ?? null);
  if (index)
    trace.registered(
      index.getOntologyByDocumentIRI(IRI.create(request.documentIRI)) === o,
    );
  return {
    failure: null,
    ...root,
    ...loaderFacts(format),
    reads,
    hints,
    documentsRead,
    initialIssues: effects.initialIssues,
    chunks,
    closure: [...manager.getImportsClosure(o)].map((member) =>
      member === o
        ? root
        : traversalIdentity(member, member.getOntologyID().ontologyIRI.value),
    ),
    ...effects.observe({ root: o, graph }),
    axioms: [...o.getAxioms()].map(tuple),
    annotations: [...o.getAnnotations()].map(tuple),
    imports: [...o.getImportsDeclarations()].map((d) => d.iri.value),
    diagnostics: context?.diagnostics ?? null,
    callbacks,
    profile: traversalProfile(profile, o),
  };
}

// Rebuild the comparison key from source reads, the effective configuration
// and the registrations on the traced attempt. Resolve a replay to its
// actual frozen fixture even when the expected label was different.
export function observedKey(id, invocation) {
  const {
    digests,
    documentIRI,
    preload,
    format,
    transport,
    explicitOptions,
    loadAnnotationAxioms,
    collectWarnings,
    parsingMode,
    profile,
  } = invocation;
  assert.equal(profile, behaviorProfileId);
  assert.equal(parsingMode, "compatible");
  assert.equal(typeof loadAnnotationAxioms, "boolean");
  assert.equal(typeof collectWarnings, "boolean");
  assert.ok(
    digests.length && new Set(digests).size === 1,
    "Incomplete or inconsistent source reads",
  );
  if (!explicitOptions) assert.ok(loadAnnotationAxioms && collectWarnings);
  const mode = !explicitOptions
    ? "default"
    : collectWarnings
      ? loadAnnotationAxioms
        ? "compatible"
        : "noAnn"
      : loadAnnotationAxioms
        ? "quiet"
        : "quietNoAnn";
  return JSON.stringify([
    fixtureNames.get(digests[0]) ??
      (invocation.generatedDigest === digests[0] ? id : "unknown"),
    digests[0],
    documentIRI,
    preload,
    format,
    mode,
    transport,
    invocation.baseIRI,
    invocation.chunks,
  ]);
}

// The manager normalizes a caller source into a separate document. Observe
// completed reads on that instance as well, without changing its bytes or
// intercepting candidate selection, registration or translation. The caller
// sources are subclasses and already record their own independent reads.
async function publicLoad(entry, widths) {
  const observations = { normalized: [] };
  const strings = StringDocumentSource.prototype;
  const streams = StreamDocumentSource.prototype;
  const getText = strings.getText,
    openBytes = streams.openBytes;
  try {
    strings.getText = function () {
      const text = getText.call(this);
      if (Object.getPrototypeOf(this) === strings)
        (observations.retry ?? observations.normalized).push({
          digest: digest(text),
          chunks: [],
        });
      return text;
    };
    streams.openBytes = function (signal) {
      const bytes = openBytes.call(this, signal);
      if (Object.getPrototypeOf(this) !== streams) return bytes;
      const records = observations.retry ?? observations.normalized;
      return (async function* () {
        const hash = createHash("sha256"),
          chunks = [];
        for await (const chunk of bytes) {
          hash.update(chunk);
          chunks.push(chunk.byteLength);
          yield chunk;
        }
        records.push({ digest: hash.digest("hex"), chunks });
      })();
    };
    const actual = await loadManager(entry, widths, undefined, observations);
    return { actual, observations };
  } finally {
    strings.getText = getText;
    streams.openBytes = openBytes;
  }
}

function publicKey(entry, actual, observations) {
  const { request } = entry;
  const documentIRI = actual.documentsRead[0];
  const expected = digest(request.text);
  const normalized = observations.normalized.find(
    (read) => read.digest !== expected,
  );
  const useNormalized = normalized && actual.reads.every((x) => x === expected);
  const value = useNormalized ? normalized.digest : actual.reads[0];
  const chunks = useNormalized ? normalized.chunks : (actual.chunks[0] ?? []);
  if (!value) return undefined;
  return observedKey(request.id, {
    ...observations,
    profile: behaviorProfileId,
    format: actual.hints[0],
    documentIRI,
    baseIRI: documentIRI,
    chunks,
    digests: [value],
    generatedDigest: expected,
  });
}

/** Run serially in the dedicated comparison process. Observe each public
 * load a second time on a fresh manager. Keep the original descriptors and
 * transaction identities. Stop tracing the primary attempt before retry.
 */
export async function observeManager(entry, widths = [7]) {
  const { actual, observations } = await publicLoad(entry, widths);
  let traced, primary, key, traceKey;
  try {
    key = publicKey(entry, actual, observations);
    ({ row: traced, primary } = await traceRdfLoads((observer) =>
      loadManager(entry, widths, observer),
    ));
    if (!fixtureNames.has(digest(entry.request.text)))
      primary.generatedDigest = digest(entry.request.text);
    traceKey = observedKey(entry.request.id, primary);
    assert.deepEqual(
      [...new Set(actual.documentsRead)],
      [entry.request.documentIRI],
    );
    assert.ok(
      observations.normalized.length,
      "Missing normalized public input",
    );
    for (const read of observations.normalized)
      assert.equal(read.digest, digest(entry.request.text));
    assert.deepEqual([...new Set(actual.hints)], [entry.request.format]);
    if (actual.failure) {
      assert.deepEqual(
        [...new Set(actual.retrySource.documentsRead)],
        [entry.request.documentIRI],
      );
      assert(observations.retry.length);
      for (const item of observations.retry)
        assert.deepEqual(item, { digest: digest(retryText), chunks: [] });
      assert.deepEqual([...new Set(actual.retrySource.hints)], ["turtle"]);
      assert.deepEqual(
        [...new Set(actual.retrySource.reads)],
        [digest(retryText)],
      );
    }
    assert.ok(
      actual.reads.length &&
        actual.reads.every((value) => value === digest(entry.request.text)),
      "Caller source mismatch",
    );
    assert.deepEqual(actual.initialIssues, []);
    assert.deepEqual(traced.initialIssues, []);
    // Registration enumeration is exclusive to the traced manager. Keep that
    // evidence even when the shared public fields also expose the defect.
    const comparable = (row) => {
      const shared = { ...row, issues: [] };
      if (row.retry) shared.retry = { ...row.retry, issues: [] };
      return documentBlanks(shared);
    };
    assert(
      compareTraversalOutcomes(comparable(traced), comparable(actual)),
      "Tracing changed the manager result",
    );
    verifyReader(
      primary,
      entry.syntax === "rdfxml" ? "rdf-xml" : "turtle",
      entry.request.format,
    );
    if (actual.failure) verifyRetry(primary.retry, entry.request.documentIRI);
    if (primary.transport === "stream") {
      assert(actual.chunks.length, "No complete caller stream");
      for (const sizes of actual.chunks)
        assert.deepEqual(sizes, primary.chunks);
    }
    assert.deepEqual(actual.callbacks, []);
    if (actual.retryCallbacks) assert.deepEqual(actual.retryCallbacks, []);
    assert.equal(key, entry.key);
    assert.equal(traceKey, entry.key);
  } catch (cause) {
    // Keep an invalid trace as evidence, without attaching its phase,
    // parser or invocation identity to the public result.
    const error = new Error(cause.message, { cause });
    error.evidence = {
      actual,
      traced,
      primary,
      observedKey: key,
      observations,
      traceKey,
    };
    throw error;
  }
  for (const issue of [...traced.issues, ...(traced.retry?.issues ?? [])])
    if (!actual.issues.includes(issue)) actual.issues.push(issue);
  actual.invocation = primary;
  actual.publicInput = observations;
  if (!actual.failure && !actual.documentIRI && primary.registered) {
    actual.documentIRI = entry.request.documentIRI;
    for (const member of actual.closure)
      if (member.documentIRI === null) member.documentIRI = actual.documentIRI;
  }
  if (actual.failure) {
    actual.failure.phase = primary.phase;
    if (actual.failure.collision && !primary.rejectedAttempt)
      actual.issues.push("Wrong provisional ontology on collision");
  }
  return actual;
}

// Each current observation contains one root model. A JS anonymous
// individual's private load scope differs from its document IRI. Preserve
// the node ID across the entire model and the corresponding RDF statements.
// Never rewrite strings in IRI, literal or annotation payloads.
export function documentBlanks(row) {
  if (row.failure || !row.documentIRI) return row;
  const scopes = new Set();
  const blank = (label) => ["blank", row.documentIRI, label];
  const tuple = (value) => {
    if (!Array.isArray(value)) return value;
    if (value[0] !== "OWLAnonymousIndividual") return value.map(tuple);
    scopes.add(value[1]);
    assert.equal(scopes.size, 1, "Mixed anonymous scopes in one root model");
    return blank(value[2]);
  };
  const term = (v) => (v?.termType === "BlankNode" ? blank(v.value) : v);
  const statement = (t) =>
    Object.fromEntries(
      Object.entries(t).map(([field, value]) => [field, term(value)]),
    );
  const result = {
    ...row,
    axioms: row.axioms.map(tuple),
    annotations: row.annotations.map(tuple),
    unparsed: row.unparsed?.map(statement) ?? null,
  };
  if (row.graphFacts?.loader?.unparsed)
    result.graphFacts = {
      ...row.graphFacts,
      loader: {
        ...row.graphFacts.loader,
        unparsed: row.graphFacts.loader.unparsed.map(statement),
      },
    };
  if (row.diagnostics)
    result.diagnostics = row.diagnostics.map((d) => {
      if (!d.quad) return d;
      const fields = { ...d, quad: statement(d.quad) };
      for (const [k, v] of Object.entries(d.quad))
        if (v.termType === "BlankNode" && fields[k] === v.value)
          fields[k] = blank(v.value);
      return fields;
    });
  return result;
}

export function compareOutcome(expected, actual) {
  if (
    expected === null ||
    expected === undefined ||
    expected.blankIdentityIndeterminate ||
    actual.issues?.length ||
    actual.retryCallbacks?.length ||
    actual.retry?.failure ||
    actual.retry?.issues?.length
  )
    return false;
  if (expected.failure) {
    if (
      !actual.failure ||
      !retryMatches(actual) ||
      !Array.isArray(actual.retryCallbacks)
    )
      return false;
    try {
      verifyRetry(actual.invocation.retry, documentIRI);
    } catch {
      return false;
    }
    if (
      expected.failure.type ===
      "org.semanticweb.owlapi.model.OWLOntologyAlreadyExistsException"
    ) {
      const root = expected.retained[0]?.ontologyIRI;
      return (
        actual.invocation.rejectedAttempt === true &&
        actual.failure?.name === "OWLOntologyStateError" &&
        compareTraversalOutcomes(actual.failure.collision, {
          stateError: true,
          code: "ONTOLOGY_STATE_INVALID",
          operation: "loadOntologyDocument",
          attemptedID: ["OWLOntologyID", ["IRI", root], null],
          conflictingIRI: root,
          rejectedAnonymous: true,
          rejectedContents: { axioms: [], annotations: [], imports: [] },
        }) &&
        actual.failure?.code === "ONTOLOGY_STATE_INVALID" &&
        actual.failure.phase === "discovery" &&
        actual.failure.message === "An ontology with this ID already exists" &&
        compareTraversalOutcomes(expected.retained, actual.retained)
      );
    }
    return matchesReconstructionRefusal(expected, actual);
  }
  return compareTraversalOutcomes(
    documentBlanks(expected),
    documentBlanks(actual),
  );
}

export function matchesReconstructionRefusal(expected, actual) {
  return (
    expected.failure.type === "java.lang.IllegalStateException" &&
    expected.failure.message === "no axiom added yet by the consumer" &&
    actual.failure?.syntaxError === true &&
    actual.failure.name === "OWLSyntaxError" &&
    actual.failure.code === "OWL_SYNTAX_ERROR" &&
    actual.failure.phase === "reconstruction" &&
    actual.failure.cause === expected.failure.message &&
    compareTraversalOutcomes(expected.retained, actual.retained)
  );
}
