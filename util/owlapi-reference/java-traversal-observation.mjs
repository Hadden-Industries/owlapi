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

const behaviorProfileId = "java-owlapi-5.5.1";
const documentIRI = "urn:roles:document";
const digest = (text) => createHash("sha256").update(text).digest("hex");

// One immutable request can supply the two JS transports and the equivalent
// default / explicit compatible configurations. Do not derive keys from results.
export function traversalInventory(fixtures) {
  const entries = [];
  for (const fixture of fixtures) {
    for (const format of ["auto", fixture.format]) {
      for (const mode of ["default", "compatible", "noAnn"]) {
        const request = {
          id: fixture.id,
          text: fixture.text,
          documentIRI,
          format,
          loadAnnotationAxioms: mode !== "noAnn",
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
          entries.push({ request, mode, transport, key });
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
  }
  if (row.failure === null)
    assert.equal(row.format, "org.semanticweb.owlapi.formats." + format);
  else assert.equal(row.format, null);
}

function source(request, transport, widths) {
  const options = {
    documentIRI: request.documentIRI,
    ...(request.format !== "auto" && { format: request.format }),
  };
  if (transport === "string")
    return new StringDocumentSource(request.text, options);
  assert.equal(transport, "stream");
  assert(
    widths.length > 0 && widths.every((w) => Number.isSafeInteger(w) && w > 0),
  );
  const bytes = new TextEncoder().encode(request.text);
  return new StreamDocumentSource(function* () {
    let start = 0,
      i = 0;
    while (start < bytes.length) {
      const end = start + widths[i++ % widths.length];
      yield bytes.subarray(start, end);
      start = end;
    }
  }, options);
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
async function loadManager({ request, mode, transport }, widths, onRefusal) {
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
  const preloaded = request.preload.map((iri) =>
    manager.createOntology(
      manager.getOWLDataFactory().getOWLOntologyID(IRI.create(iri)),
    ),
  );
  function retained() {
    return preloaded
      .filter((o) => manager.getOntology(o.getOntologyID()) === o)
      .map((o) => identity(o, o.getOntologyID().ontologyIRI.value));
  }
  const options =
    mode === "default"
      ? undefined
      : {
          parsingMode: "compatible",
          loadAnnotationAxioms: request.loadAnnotationAxioms,
        };
  const input = source(request, transport, widths);
  let graph;
  try {
    graph = await manager.loadOntologyGraphFromOntologyDocument(input, options);
  } catch (error) {
    if (!error.code || callbacks.length) throw error;
    onRefusal?.();
    const surviving = retained();
    // There is no public enumeration of all registered documents. Verify
    // withdrawal by reusing the failed document IRI on this disposable manager.
    const retry = await manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(
        "<urn:retry:C> a <http://www.w3.org/2002/07/owl#Class> .",
        { documentIRI: request.documentIRI, format: "turtle" },
      ),
    );
    assert.equal(retry.getAxiomCount(), 1);
    return {
      failure: {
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
      retained: surviving,
      callbacks,
    };
  }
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
    retained: [...retained(), root],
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

/** Run serially in the dedicated comparison process. Observe refusals a
 * second time on a new manager. Trace the boundary that actually threw,
 * not the error code (also used by other stages) or the successful retry.
 */
export async function observeManager(entry, widths = [7]) {
  const actual = await loadManager(entry, widths);
  if (!actual.failure) return actual;
  const proto = RdfToOwlTranslator.prototype;
  const prepare = proto.prepare;
  let phase = "selection",
    failed;
  try {
    proto.prepare = async function (...args) {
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
    const traced = await loadManager(entry, widths, () => {
      failed ??= phase;
    });
    assert.deepEqual(traced, actual, "Tracing changed the manager result");
    actual.failure.phase = failed ?? "unobserved";
    return actual;
  } finally {
    proto.prepare = prepare;
  }
}

/** Choose only a complete fresh explicit outcome already seen on every
 * corresponding route. The caller keeps advanced histories separately. */
export function referenceDecision({ explicit, auto }) {
  if (explicit.length < 2 || auto.length < 2) return null;
  const first = explicit[0];
  return explicit.every((x) => compareTraversalOutcomes(x, first)) &&
    auto.some((x) => compareTraversalOutcomes(x, first))
    ? first
    : null;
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
  const result = {
    ...row,
    axioms: row.axioms.map(tuple),
    annotations: row.annotations.map(tuple),
    unparsed: row.unparsed.map((t) =>
      Object.fromEntries(
        Object.entries(t).map(([field, term]) => [
          field,
          term.termType === "BlankNode" ? blank(term.value) : term,
        ]),
      ),
    ),
  };
  return result;
}

export function compareOutcome(expected, actual) {
  if (expected.failure) {
    if (
      expected.failure.type ===
      "org.semanticweb.owlapi.model.OWLOntologyAlreadyExistsException"
    ) {
      return (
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
