import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import { loaderFacts } from "./java-traversal-effects.mjs";
import {
  completeProfile,
  ownedProfile,
  sharedProfile,
  traversalProfile,
} from "./java-traversal-profile.mjs";
import {
  captureGrammar,
  captureXmlProvider,
} from "./java-traversal-grammar.mjs";
import {
  documentBlanks,
  observedKey,
  traversalIdentity,
  traversalInventory,
  traversalSource,
} from "./java-traversal-observation.mjs";

const behaviorProfileId = "java-owlapi-5.5.1";
const tuple = (item) => item.toStructuralTuple();

/** A direct request uses the frozen input without the manager registrations. */
export function directKey({ key }) {
  const expected = JSON.parse(key);
  expected[3] = [];
  return JSON.stringify(expected);
}

/** A fresh syntax read and a direct translation without a manager, discovery,
 * preloaded registrations, import resolution or an imported signature. Auto
 * is a source hint here. The corpus selects the actual adapter explicitly.
 */
export async function observeDirect(entry) {
  const { request, syntax, mode, transport } = entry;
  const xml = syntax === "rdfxml";
  const format = xml ? OWLDocumentFormats.RDF_XML : OWLDocumentFormats.TURTLE;
  const adapter = xml ? new RdfXmlSyntaxAdapter() : createTurtleSyntaxAdapter();
  const parse = adapter.parse;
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
    preload: [],
    documentIRI,
    profile: configuration.getBehaviorProfileId(),
    parsingMode: configuration.parsingMode,
    loadAnnotationAxioms: configuration.loadAnnotationAxioms,
    collectWarnings: configuration.collectWarnings,
    explicitOptions: mode !== "default",
  };
  const actual = { invocation, chunks };
  let observed;
  try {
    // Keep the direct result even if the replay belongs to a different
    // request. Only an independently verified read receives a coverage key.
    Object.assign(
      actual,
      await translate(
        adapter,
        parse,
        source,
        configuration,
        format,
        invocation,
      ),
    );
    invocation.chunks = chunks[0] ?? [];
    // Frozen fixture names come from the digest of the bytes actually read.
    // Generated controls can use the supplied name only for their own bytes.
    invocation.generatedDigest = createHash("sha256")
      .update(request.text)
      .digest("hex");
    observed = observedKey(request.id, invocation);
    assert.equal(invocation.javaGraph, true, "Unexpected RDF graph policy");
    if (xml) {
      assert.equal(invocation.xmlProvider, "RdfXmlParser");
      assert.equal(invocation.xmlReceivers, 1);
      assert.equal(
        invocation.xmlBaseIRI,
        request.documentIRI,
        "Unexpected RDF/XML parser base",
      );
    } else {
      assert.equal(invocation.grammar, "Turtle");
      assert.equal(
        invocation.grammarBaseIRI,
        request.documentIRI,
        "Unexpected grammar base",
      );
    }
    assert.equal(syntax, format.key);
    assert.ok(invocation.format === "auto" || invocation.format === syntax);
    assert.equal(digests.length, 1);
    assert.equal(chunks.length, invocation.transport === "stream" ? 1 : 0);
    assert.equal(observed, directKey(entry));
    return { ...actual, observedKey: observed, key: observed };
  } catch (cause) {
    const error = new Error(cause.message, { cause });
    error.evidence = { actual, observedKey: observed };
    throw error;
  }
}

async function translate(
  adapter,
  parse,
  source,
  configuration,
  format,
  invocation,
) {
  const { documentIRI } = invocation;
  const xml = format === OWLDocumentFormats.RDF_XML;
  let dataset, translated, syntaxDiagnostics;
  let phase = "syntax";
  try {
    const read = () => parse.call(adapter, source, configuration);
    const parsed = xml
      ? await captureXmlProvider(invocation, read)
      : await captureGrammar(invocation, read);
    dataset = xml ? parsed : parsed.dataset;
    invocation.javaGraph = dataset?.usesJavaRdfHandlerOrder;
    syntaxDiagnostics = xml ? readRdfXmlDiagnostics(dataset) : [];
    invocation.baseIRI =
      (xml ? readRdfXmlDocumentBase(dataset) : parsed.baseIRI) ?? documentIRI;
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
  const report = await new OWL2DLProfile({ behaviorProfileId }).checkOntology(
    ontology,
  );
  return {
    failure: null,
    ...traversalIdentity(ontology, context.documentIRI?.value ?? null),
    merged: context.merged,
    selectedGraph: context.selectedGraph && {
      termType: context.selectedGraph.termType,
      value: context.selectedGraph.value,
    },
    ...loaderFacts(format.withOntologyLoaderMetaData(context.loaderMetaData)),
    axioms: [...ontology.getAxioms()].map(tuple),
    annotations: [...ontology.getAnnotations()].map(tuple),
    imports: [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
    diagnostics: [...syntaxDiagnostics, ...context.diagnostics],
    profile: traversalProfile(report, ontology),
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

const e3Keys = new Set(
  traversalInventory(
    traversalCases.filter((fixture) => fixture.id === "E3"),
  ).map(directKey),
);

// Only E3 imports the preloaded, empty leaf. The direct translator has no
// resolver. Exclude its one expected closure check from the comparison copy
// only when both manager observations confirm that exact import was resolved.
function sharedDirectProfile(direct, actual) {
  const { profile } = direct;
  const leaf = "urn:roles:leaf";
  if (
    !e3Keys.has(direct.key) ||
    !same(direct.imports, [leaf]) ||
    !same(actual.imports, [leaf])
  )
    return profile;
  const { ontologyIRI, versionIRI, documentIRI } = actual;
  const expected = {
    closure: [
      { ontologyIRI, versionIRI, documentIRI },
      { ontologyIRI: leaf, versionIRI: null, documentIRI: leaf },
    ],
  };
  if (
    !same({ closure: actual.closure }, expected) ||
    !same({ closure: actual.graphFacts?.importsClosure }, expected)
  )
    return profile;
  const checks = profile?.unverifiedChecks;
  const index = checks?.findIndex((check) =>
    same(check, { code: "IMPORT_CLOSURE_INCOMPLETE" }),
  );
  return index >= 0
    ? { ...profile, unverifiedChecks: checks.toSpliced(index, 1) }
    : profile;
}

/** Compare the document model, metadata, diagnostics and profile together.
 * A manager-only identity conflict leaves no completed model to compare.
 */
export function compareShared(direct, actual) {
  const failure = actual.failure;
  if (
    direct.failure === null &&
    (direct.documentIRI !== direct.invocation?.baseIRI ||
      !ownedProfile(direct.profile))
  )
    return false;
  if (
    direct.failure === null &&
    failure?.code === "ONTOLOGY_STATE_INVALID" &&
    failure.name === "OWLOntologyStateError" &&
    failure.collision?.stateError === true &&
    failure.collision.operation === "loadOntologyDocument" &&
    ["discovery", "publication"].includes(failure.phase)
  ) {
    // E3's candidate identity depends on import filtering. In the fixed
    // named collision the manager has already observed the complete ID.
    if (!e3Keys.has(direct.key)) {
      const { ontologyIRI, versionIRI } = direct;
      if (
        !completeProfile(direct.profile) ||
        typeof ontologyIRI !== "string" ||
        !same(failure.collision.attemptedID, [
          "OWLOntologyID",
          ["IRI", ontologyIRI],
          versionIRI === null ? null : ["IRI", versionIRI],
        ])
      )
        return false;
    }
    return null;
  }
  const rejected = direct.failure !== null;
  if (rejected !== (failure !== null)) return false;
  // Only the Turtle manager publishes the selected graph in its context.
  if (!rejected && direct.format === "turtle") {
    const context = actual.graphFacts?.context;
    if (
      typeof direct.merged !== "boolean" ||
      !direct.selectedGraph ||
      direct.merged !== context?.merged ||
      !same(direct.selectedGraph, context.selectedGraph)
    )
      return false;
  }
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
  const directFields = select(left);
  const managedFields = select(right);
  if (!rejected) {
    // Load-local revisions can differ. Validate each assessment against its
    // own measured closure before comparing the shared profile findings.
    const assessment = sharedDirectProfile(direct, actual);
    if (!completeProfile(assessment) || !completeProfile(actual.profile))
      return false;
    directFields.profile = sharedProfile(assessment);
    managedFields.profile = sharedProfile(actual.profile);
  }
  return same(documentBlanks(directFields), documentBlanks(managedFields));
}
