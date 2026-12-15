import assert from "node:assert/strict";
import {
  OWL2DLProfile,
  OWLAPIError,
  OWLDataFactory,
  OWLDocumentFormats,
  OWLOntologyLoaderConfiguration,
  OWLSyntaxError,
  StreamDocumentSource,
} from "../../index.js";
import { RdfToOwlTranslator } from "../../internal/mapping/rdfToOwlTranslator.js";
import { createTurtleSyntaxAdapter } from "../../internal/parsing/rdf/n3SyntaxAdapter.js";
import {
  RdfXmlSyntaxAdapter,
  readRdfXmlDiagnostics,
  readRdfXmlDocumentBase,
} from "../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js";
import { compareTraversalOutcomes as same } from "./java-traversal-comparison.mjs";
import { loaderFacts } from "./java-traversal-effects.mjs";
import {
  documentBlanks,
  observedKey,
  traversalIdentity,
  traversalProfile,
  traversalSource,
} from "./java-traversal-observation.mjs";

const behaviorProfileId = "java-owlapi-5.5.1";
const tuple = (item) => item.toStructuralTuple();

/** A fresh syntax read and a direct translation without a manager, discovery,
 * preloaded registrations, import resolution or an imported signature. Auto
 * is a source hint here. The corpus selects the actual adapter explicitly.
 */
export async function observeDirect({ request, syntax, mode, transport, key }) {
  const xml = syntax === "rdfxml";
  const format = xml ? OWLDocumentFormats.RDF_XML : OWLDocumentFormats.TURTLE;
  assert.equal(syntax, format.key);
  const adapter = xml ? new RdfXmlSyntaxAdapter() : createTurtleSyntaxAdapter();
  const configuration = new OWLOntologyLoaderConfiguration({
    behaviorProfileId,
    ...(mode !== "default" && {
      parsingMode: "compatible",
      loadAnnotationAxioms: request.loadAnnotationAxioms,
      collectWarnings: !mode.startsWith("quiet"),
    }),
  });
  const digests = [],
    chunks = [];
  const source = traversalSource(request, transport, [7], digests, chunks);
  const documentIRI = source.getDocumentIRI().value;
  const hint = source.getFormat();
  const invocation = {
    adapter: adapter.constructor.name,
    syntax: format.key,
    format: hint?.key ?? hint ?? "auto",
    transport: source instanceof StreamDocumentSource ? "stream" : "string",
    digests,
    chunks,
    documentIRI,
    profile: configuration.getBehaviorProfileId(),
    parsingMode: configuration.parsingMode,
    loadAnnotationAxioms: configuration.loadAnnotationAxioms,
    collectWarnings: configuration.collectWarnings,
    explicitOptions: mode !== "default",
  };
  assert.ok(invocation.format === "auto" || invocation.format === syntax);
  let dataset, translated, syntaxDiagnostics;
  let phase = "syntax";
  try {
    const parsed = await adapter.parse(source, configuration);
    dataset = xml ? parsed : parsed.dataset;
    syntaxDiagnostics = xml ? readRdfXmlDiagnostics(dataset) : [];
    invocation.baseIRI =
      (xml ? readRdfXmlDocumentBase(dataset) : parsed.baseIRI) ?? documentIRI;
    // Reuse the frozen source contract, excluding manager registrations.
    // The digest in the inventory also binds any generated test inputs.
    const expected = JSON.parse(key);
    expected[3] = [];
    assert.equal(digests.length, 1);
    assert.equal(chunks.length, transport === "stream" ? 1 : 0);
    const observed = observedKey(request.id, {
      ...invocation,
      preload: [],
      chunks: chunks[0] ?? [],
      generatedDigest: expected[1],
    });
    assert.deepEqual(JSON.parse(observed), expected);
    const dataFactory = new OWLDataFactory({ behaviorProfileId });
    phase = "reconstruction";
    translated = await new RdfToOwlTranslator({ dataFactory }).translate(
      dataset,
      {
        configuration,
        documentIRI,
        baseIRI: invocation.baseIRI,
      },
    );
  } catch (error) {
    if (!(error instanceof OWLAPIError)) throw error;
    return {
      invocation,
      failure: {
        ...error,
        syntaxError: error instanceof OWLSyntaxError,
        phase,
        name: error.name,
        code: error.code,
        message: error.message,
        iri: error.iri?.value ?? error.iri ?? null,
        reason: error.reason ?? null,
        line: error.line ?? null,
        column: error.column ?? null,
        cause: error.cause?.message ?? null,
      },
    };
  } finally {
    dataset?.release();
  }
  const { ontology, context } = translated;
  assert.equal(context.documentIRI.value, invocation.baseIRI);
  const report = await new OWL2DLProfile({ behaviorProfileId }).checkOntology(
    ontology,
  );
  return {
    invocation,
    failure: null,
    ...traversalIdentity(ontology, documentIRI),
    ...loaderFacts(format.withOntologyLoaderMetaData(context.loaderMetaData)),
    axioms: [...ontology.getAxioms()].map(tuple),
    annotations: [...ontology.getAnnotations()].map(tuple),
    imports: [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
    diagnostics: [...syntaxDiagnostics, ...context.diagnostics],
    profile: traversalProfile(report),
  };
}

const modelFields = [
  "ontologyIRI",
  "versionIRI",
  "documentIRI",
  "format",
  "axioms",
  "annotations",
  "imports",
  "tripleCount",
  "headerState",
  "unparsed",
  "guessedDeclarations",
  "diagnostics",
  "profile",
];
const failureFields = [
  "phase",
  "name",
  "code",
  "syntaxError",
  "message",
  "iri",
  "reason",
  "line",
  "column",
  "cause",
];

/** Compare the document model, metadata, diagnostics and profile together.
 * A manager-only identity conflict leaves no completed model to compare.
 */
export function compareShared(direct, actual) {
  const failure = actual.failure;
  if (
    direct.failure === null &&
    failure?.code === "ONTOLOGY_STATE_INVALID" &&
    failure.name === "OWLOntologyStateError" &&
    failure.collision?.stateError === true &&
    failure.collision.operation === "loadOntologyDocument" &&
    ["discovery", "publication"].includes(failure.phase)
  )
    return null;
  const rejected = direct.failure !== null;
  if (rejected !== (failure !== null)) return false;
  const fields = rejected ? failureFields : modelFields;
  const left = rejected ? direct.failure : direct;
  const right = rejected ? failure : actual;
  if (
    fields.some(
      (key) => left?.[key] === undefined || right?.[key] === undefined,
    )
  )
    return false;
  const select = (row) =>
    Object.fromEntries(fields.map((key) => [key, row[key]]));
  return same(documentBlanks(select(left)), documentBlanks(select(right)));
}
