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
import { RdfToOwlTranslator } from "../../internal/mapping/rdfToOwlTranslator.js";
import { OWLParserRegistry } from "../../internal/parsing/parserRegistry.js";
import {
  collisionIdentity,
  managerEffects,
  traceManagerIndex,
} from "./java-traversal-effects.mjs";

const behaviorProfileId = "java-owlapi-5.5.1";
const documentIRI = "urn:roles:document";
const digest = (text) => createHash("sha256").update(text).digest("hex");

// One immutable request can supply the two JS transports and the equivalent
// default / explicit compatible configurations. Do not derive keys from results.
export function traversalInventory(fixtures) {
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
) {
  assert.equal(row.id, request.id);
  assert.equal(row.requestedDocumentIRI, request.documentIRI);
  assert.equal(row.requestedFormat, request.format);
  assert.equal(row.inputSha256, digest(request.text));
  assert.deepEqual(row.preload, request.preload);
  assert.equal(row.loadAnnotationAxioms, request.loadAnnotationAxioms);
  const [parser, format] =
    parsers[syntax === "rdfxml" ? syntax : request.format];
  if (traced) {
    assert.equal(row.enteredParser, true);
    assert.equal(row.parser, "org.semanticweb.owlapi." + parser);
    assert.equal(row.attemptedParsers.at(-1), row.parser);
  } else {
    assert.equal(row.enteredParser, null);
    assert.equal(row.parser, null);
    assert.deepEqual(row.attemptedParsers, []);
  }
  if (row.failure === null)
    assert.equal(row.format, "org.semanticweb.owlapi.formats." + format);
  else assert.equal(row.format, null);
}

// Observe the values returned to each manager through the public source
// contract. Auto selection can read just a prefix on a declined attempt.
function source(request, transport, widths, digests) {
  const options = {
    documentIRI: request.documentIRI,
    ...(request.format !== "auto" && { format: request.format }),
  };
  if (transport === "string") {
    return new (class extends StringDocumentSource {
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
  return new (class extends StreamDocumentSource {
    async *openBytes(signal) {
      const hash = createHash("sha256");
      for await (const chunk of super.openBytes(signal)) {
        hash.update(chunk);
        yield chunk;
      }
      digests.push(hash.digest("hex"));
    }
  })(open, options);
}

function identity(o, document) {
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
async function loadManager({ request, mode, transport }, widths, trace) {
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
  const reads = trace?.digests ?? [];
  const input = source(request, transport, widths, reads);
  if (trace) {
    trace.transport =
      input instanceof StreamDocumentSource ? "stream" : "string";
    trace.explicitOptions = options !== undefined;
    trace.preload = preloaded.map((o) => o.getOntologyID().ontologyIRI.value);
  }
  let graph;
  try {
    graph = await manager.loadOntologyGraphFromOntologyDocument(input, options);
  } catch (error) {
    if (!error.code || callbacks.length) throw error;
    if (trace) trace.finished = true;
    const primary = callbacks.slice();
    const collision =
      error.code === "ONTOLOGY_STATE_INVALID"
        ? collisionIdentity(error, preloaded)
        : undefined;
    const outcome = await effects.refusal(error);
    assert.ok(
      reads.length && reads.every((x) => x === digest(request.text)),
      "Source mismatch on refusal",
    );
    return {
      failure: {
        collision,
        syntaxError: error instanceof OWLSyntaxError,
        name: error.name,
        code: error.code,
        line: error.line ?? null,
        column: error.column ?? null,
        reason: error.reason ?? null,
        message: error.message,
        cause: causeMessage(error),
        phase: "unobserved",
      },
      ...outcome,
      callbacks: primary,
      retryCallbacks: callbacks.slice(primary.length),
    };
  }
  assert.ok(
    reads.length && reads.every((x) => x === digest(request.text)),
    "Source mismatch on success",
  );
  assert.deepEqual(callbacks, []);
  const { ontology: o, documents } = graph;
  const context = documents.find((d) => d.ontology === o).context;
  const format = manager.getOntologyFormat(o);
  const metadata = format.getOntologyLoaderMetaData();
  const document = context.documentIRI.value;
  assert.equal(document, request.documentIRI);
  assert.equal(manager.getOntology(o.getOntologyID()), o);
  const profile = await new OWL2DLProfile({ behaviorProfileId }).checkOntology(
    o,
  );
  const root = identity(o, document);
  return {
    failure: null,
    ...root,
    format: format.key,
    closure: [...manager.getImportsClosure(o)].map((member) =>
      member === o
        ? root
        : identity(member, member.getOntologyID().ontologyIRI.value),
    ),
    ...effects.observe({ root: o }),
    axioms: [...o.getAxioms()].map(tuple),
    annotations: [...o.getAnnotations()].map(tuple),
    imports: [...o.getImportsDeclarations()].map((d) => d.iri.value),
    unparsed: metadata.getUnparsedTriples(),
    tripleCount: metadata.getTripleCount(),
    headerState: metadata.getHeaderState(),
    guessedDeclarations: metadata.getGuessedDeclarations(),
    diagnostics: context.diagnostics,
    callbacks,
    profile: {
      inProfile: profile.isInProfile(),
      violations: profile
        .getViolations()
        .map((v) => v.code)
        .sort(),
    },
  };
}

// Rebuild the comparison key from source reads, the effective configuration
// and the registrations on the traced attempt. Only the fixture label comes
// from the request. The inventory is fixed before creating a manager.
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
    id,
    digests[0],
    documentIRI,
    preload,
    format,
    mode,
    transport,
  ]);
}

/** Run serially in the dedicated comparison process. Observe each public
 * load a second time on a fresh manager. Keep the original descriptors and
 * transaction identities. Stop tracing the primary attempt before retry.
 */
export async function observeManager(entry, widths = [7]) {
  const actual = await loadManager(entry, widths);
  const proto = RdfToOwlTranslator.prototype;
  const prepare = proto.prepare;
  const registry = OWLParserRegistry.prototype;
  const resolve = registry.resolveCandidates;
  const trace = { digests: [], attempted: [], readers: [] };
  let phase = "selection",
    failed;
  try {
    registry.resolveCandidates = function (source, config, ...rest) {
      const candidates = resolve.call(this, source, config, ...rest);
      if (trace.finished) return candidates;
      const hint = source.getFormat();
      Object.assign(trace, {
        profile: config.getBehaviorProfileId(),
        parsingMode: config.parsingMode,
        loadAnnotationAxioms: config.loadAnnotationAxioms,
        collectWarnings: config.collectWarnings,
        format: hint?.key ?? hint ?? "auto",
        documentIRI: source.getDocumentIRI().value,
      });
      return (function* () {
        for (const candidate of candidates) {
          if (candidate.eligible) trace.attempted.push(candidate.descriptor.id);
          yield candidate;
        }
      })();
    };
    proto.prepare = async function (...args) {
      if (trace.finished) return prepare.apply(this, args);
      trace.readers.push(trace.attempted.at(-1));
      phase = "preparation";
      try {
        const prepared = await prepare.apply(this, args);
        const reconstruct = prepared.reconstruct;
        prepared.reconstruct = async function (...params) {
          phase = "reconstruction";
          try {
            const result = await reconstruct.apply(this, params);
            phase = "publication";
            return result;
          } catch (error) {
            failed ??= phase;
            throw error;
          }
        };
        phase = "discovery";
        return prepared;
      } catch (error) {
        failed ??= phase;
        throw error;
      }
    };
    const traced = await loadManager(entry, widths, trace);
    assert(
      compareTraversalOutcomes(documentBlanks(traced), documentBlanks(actual)),
      "Tracing changed the manager result",
    );
    const parser = entry.syntax === "rdfxml" ? "rdf-xml" : "turtle";
    assert.deepEqual(trace.readers, [parser], "Unexpected RDF reader");
    assert.equal(
      trace.attempted.at(-1),
      parser,
      "Parser changed after reconstruction",
    );
    assert.equal(observedKey(entry.request.id, trace), entry.key);
    if (actual.failure) actual.failure.phase = failed ?? phase;
    actual.invocation = trace;
    return actual;
  } finally {
    proto.prepare = prepare;
    registry.resolveCandidates = resolve;
  }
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
    unparsed: row.unparsed.map(statement),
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

// The Java consumer leaves one functional type pending. The JavaScript
// manager additionally reports its graph policy, independently of warnings.
export function groupedDiagnosticsAgree(entry, actual) {
  if (!entry.request.id.startsWith("group")) return true;
  const { diagnostics, unparsed } = actual;
  if (actual.failure || unparsed.length !== 1) return false;
  const [merge, warning] = diagnostics;
  if (
    merge?.code !== "RDF_DATASET_GRAPHS_MERGED" ||
    merge.severity !== "warning" ||
    merge.sourceGraphCount !== 1
  )
    return false;
  if (entry.mode.startsWith("quiet")) return diagnostics.length === 1;
  const [pending] = unparsed;
  return (
    diagnostics.length === 2 &&
    warning.code === "RDF_UNCONSUMED_OWL_TRIPLE" &&
    warning.severity === "warning" &&
    warning.graph === "" &&
    ["subject", "predicate", "object"].every(
      (k) =>
        warning[k] === pending[k].value &&
        compareTraversalOutcomes(warning.quad?.[k], pending[k]),
    ) &&
    warning.quad?.graph?.termType === "DefaultGraph" &&
    warning.quad.graph.value === ""
  );
}

export function compareOutcome(expected, actual) {
  if (
    actual.issues?.length ||
    actual.retryCallbacks?.length ||
    actual.retry?.failure ||
    actual.retry?.issues?.length
  )
    return false;
  if (expected.failure) {
    if (
      expected.failure.type ===
      "org.semanticweb.owlapi.model.OWLOntologyAlreadyExistsException"
    ) {
      const root = expected.retained[0]?.ontologyIRI;
      return (
        actual.failure?.name === "OWLOntologyStateError" &&
        compareTraversalOutcomes(actual.failure.collision, {
          stateError: true,
          code: "ONTOLOGY_STATE_INVALID",
          operation: "loadOntologyDocument",
          attemptedID: ["OWLOntologyID", ["IRI", root], null],
          conflictingIRI: root,
          rejectedAnonymous: true,
        }) &&
        actual.failure?.code === "ONTOLOGY_STATE_INVALID" &&
        actual.failure.phase === "discovery" &&
        actual.failure.message === "An ontology with this ID already exists" &&
        compareTraversalOutcomes(expected.retained, actual.retained)
      );
    }
    return (
      expected.failure.type === "java.lang.IllegalStateException" &&
      expected.failure.message === "no axiom added yet by the consumer" &&
      actual.failure?.syntaxError === true &&
      actual.failure?.code === "OWL_SYNTAX_ERROR" &&
      actual.failure.phase === "reconstruction" &&
      actual.failure.cause === expected.failure.message &&
      compareTraversalOutcomes(expected.retained, actual.retained)
    );
  }
  return compareTraversalOutcomes(
    documentBlanks(expected),
    documentBlanks(actual),
  );
}
