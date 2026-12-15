import { isDeepStrictEqual } from "node:util";
import {
  IRI,
  OWLOntology,
  OWLOntologyStateError,
  StringDocumentSource,
} from "../../index.js";
import { ManagedOntologyIndex } from "../../internal/loading/managedOntologyIndex.js";
import { mergeDiagnosticMatches } from "./java-traversal-diagnostics.mjs";

/** Record the attempted named identity separately from the rejected anonymous object.
 * Only an actual preloaded instance can establish the conflicting registration.
 */
export function collisionIdentity(error, preloaded) {
  const rejected = error.ontology;
  const id = rejected instanceof OWLOntology ? rejected.getOntologyID() : null;
  const conflict = preloaded.find((o) => o === error.conflictingOntology);
  return {
    stateError: error instanceof OWLOntologyStateError,
    code: error.code ?? null,
    operation: error.operation ?? null,
    attemptedID: error.ontologyID?.toStructuralTuple?.() ?? null,
    conflictingIRI: conflict?.getOntologyID().ontologyIRI?.value ?? null,
    rejectedAnonymous:
      id !== null &&
      !id.ontologyIRI &&
      !id.versionIRI &&
      !preloaded.includes(rejected),
  };
}

// Only for a second, serial trace on a fresh, empty manager. Capture its
// actual index receiver via one synchronous public lookup before any load.
// Never install an interceptor across an await or alter registration itself.
export function traceManagerIndex(manager) {
  const proto = ManagedOntologyIndex.prototype;
  const original = proto.getOntologyByID;
  let index;
  const probe = manager
    .getOWLDataFactory()
    .getOWLOntologyID(IRI.create("urn:trace:probe"));
  try {
    proto.getOntologyByID = function (id) {
      if (id === probe) index = this;
      return original.call(this, id);
    };
    manager.getOntology(probe);
  } finally {
    proto.getOntologyByID = original;
  }
  if (!index || index.ontologies().length)
    throw new Error("Missing fresh manager trace");
  return index;
}

function contents(ontology) {
  return {
    axioms: [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
    annotations: [...ontology.getAnnotations()].map((a) =>
      a.toStructuralTuple(),
    ),
    imports: [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
  };
}

function identity(o, documentIRI) {
  const id = o.getOntologyID();
  return {
    ontologyIRI: id.ontologyIRI?.value ?? null,
    versionIRI: id.versionIRI?.value ?? null,
    documentIRI,
  };
}

function describe(error) {
  return {
    name: error?.name ?? null,
    code: error?.code ?? null,
    message: error?.message ?? String(error),
  };
}

function isolated(manager, ontology) {
  const closure = [...manager.getImportsClosure(ontology)];
  return closure.length === 1 && closure[0] === ontology;
}

function loaderFacts(format) {
  const metadata = format?.getOntologyLoaderMetaData?.();
  return {
    format: format?.key ?? null,
    tripleCount: metadata?.getTripleCount() ?? null,
    headerState: metadata?.getHeaderState() ?? null,
    unparsed: metadata?.getUnparsedTriples() ?? null,
    guessedDeclarations: metadata?.getGuessedDeclarations() ?? null,
  };
}

/** Recheck the returned document against the manager's separate receipt.
 * The two observations share a blank-node scope, so compare exact terms.
 */
export function returnedMetadataMatches(actual) {
  return sameLoader(actual.graphFacts?.loader, actual);
}

function sameLoader(
  loader,
  { format, tripleCount, headerState, unparsed, guessedDeclarations },
) {
  return (
    typeof format === "string" &&
    Number.isSafeInteger(tripleCount) &&
    typeof headerState === "string" &&
    Array.isArray(unparsed) &&
    Array.isArray(guessedDeclarations) &&
    isDeepStrictEqual(loader, {
      format,
      tripleCount,
      headerState,
      unparsed,
      guessedDeclarations,
    })
  );
}

// E3 imports the pre-existing leaf. Only the root was read in this attempt.
// Compare the actual objects before reducing them to serializable identities.
function returnedGraph(manager, graph, root, document, imported, issues) {
  const { documents, importsClosure } = graph;
  const entry = documents[0];
  if (
    graph.ontology !== root ||
    documents.length !== 1 ||
    entry.ontology !== root ||
    entry.context.documentIRI?.value !== document.value
  )
    issues.push("graph documents");
  const loader = loaderFacts(entry?.context.format);
  if (!sameLoader(loader, loaderFacts(manager.getOntologyFormat(root))))
    issues.push("graph loader metadata");
  const closure = manager.getImportsClosure(root);
  const members = new Set(importsClosure);
  const expected = new Set([root, ...imported]);
  if (
    importsClosure.length !== expected.size ||
    members.size !== expected.size ||
    closure.size !== expected.size ||
    [...expected].some((o) => !members.has(o) || !closure.has(o))
  )
    issues.push("graph imports closure");
  return {
    loader,
    documents: documents.map((d) =>
      identity(d.ontology, d.context.documentIRI?.value ?? null),
    ),
    importsClosure: importsClosure.map((o) =>
      identity(
        o,
        o === root
          ? document.value
          : (o.getOntologyID().ontologyIRI?.value ?? null),
      ),
    ),
  };
}

// Recheck the recorded evidence independently of the observer's success
// flags. Every retry in this sealed corpus is the same one-statement document.
export function retryMatches(actual) {
  const retry = actual?.retry;
  if (
    !retry ||
    !Array.isArray(actual.retained) ||
    !isDeepStrictEqual(actual.issues, [])
  )
    return false;
  const root = {
    ontologyIRI: null,
    versionIRI: null,
    documentIRI: "urn:roles:document",
  };
  return (
    retry.failure === null &&
    isDeepStrictEqual(retry.issues, []) &&
    retry.format === "turtle" &&
    Array.isArray(retry.diagnostics) &&
    retry.diagnostics.length === 1 &&
    mergeDiagnosticMatches(retry.diagnostics[0]) &&
    isDeepStrictEqual(retry.root, root) &&
    isDeepStrictEqual(retry.model, {
      axioms: [
        ["OWLDeclarationAxiom", ["OWLClass", ["IRI", "urn:retry:C"]], []],
      ],
      annotations: [],
      imports: [],
    }) &&
    isDeepStrictEqual(retry.metadata, {
      tripleCount: 1,
      headerState: "PARSED_ONE_HEADER",
      unparsed: [],
      guessedDeclarations: [],
    }) &&
    isDeepStrictEqual(retry.graphFacts, {
      loader: { format: retry.format, ...retry.metadata },
      documents: [root],
      importsClosure: [root],
    }) &&
    isDeepStrictEqual(retry.retained, [...actual.retained, root])
  );
}

// For the sealed traversal fixtures only. Each existing ontology is a named
// empty registration. No root adds a separately loaded document.
// Keep pre-retry registrations distinct from the retry result. A secondary
// refusal must never replace the original error in the traversal ledger.
export function managerEffects(manager, preloaded, request, index) {
  const document = IRI.create(request.documentIRI);
  const original = preloaded.map((o, n) => ({
    o,
    id: o.getOntologyID(),
    documentIRI: request.preload[n],
  }));
  const empty = { axioms: [], annotations: [], imports: [] };
  const initialIssues = [];
  // Validate before the load, even if a later mutation restores a missing
  // registration or clears an unexpected declaration.
  for (const issue of observe().issues)
    initialIssues.push(typeof issue === "string" ? "initial " + issue : issue);

  function observe({ root, failed, graph, retry = false } = {}) {
    const issues = [...initialIssues];
    const retained = [];
    let graphFacts;
    try {
      if (original.length !== request.preload.length)
        issues.push("preload count");
      for (const { o, id, documentIRI } of original) {
        if (manager.getOntology(id) !== o) {
          issues.push("preload identity " + documentIRI);
          continue;
        }
        retained.push(identity(o, documentIRI));
        if (
          o.getOntologyID() !== id ||
          id.ontologyIRI?.value !== documentIRI ||
          id.versionIRI ||
          !isDeepStrictEqual(contents(o), empty) ||
          !isolated(manager, o)
        )
          issues.push("changed preload " + documentIRI);
        if (
          index &&
          (index.getOntologyByID(id) !== o ||
            index.getOntologyByDocumentIRI(IRI.create(documentIRI)) !== o)
        )
          issues.push("preload registration " + documentIRI);
      }
      if (failed && manager.getOntology(failed.getOntologyID()) === failed) {
        retained.push(
          identity(
            failed,
            index?.getOntologyByDocumentIRI(document) === failed
              ? document.value
              : null,
          ),
        );
        issues.push("retained rejected ontology by ID");
      }
      if (root) {
        retained.push(identity(root, document.value));
        if (
          root === failed ||
          preloaded.includes(root) ||
          manager.getOntology(root.getOntologyID()) !== root ||
          (index && index.getOntologyByID(root.getOntologyID()) !== root)
        )
          issues.push("root identity");
        const imports = !retry && request.id === "E3" ? ["urn:roles:leaf"] : [];
        if (
          !isDeepStrictEqual(
            [...root.getImportsDeclarations()].map((d) => d.iri.value),
            imports,
          )
        )
          issues.push("unexpected root imports");
        graphFacts = returnedGraph(
          manager,
          graph,
          root,
          document,
          imports.map((iri) => original.find((o) => o.documentIRI === iri)?.o),
          issues,
        );
      }
      if (index) {
        const expected = new Set(preloaded);
        if (root) expected.add(root);
        const actual = index.ontologies();
        if (
          actual.length !== expected.size ||
          actual.some((o) => !expected.has(o))
        )
          issues.push("unexpected manager registrations");
        if (index.getOntologyByDocumentIRI(document) !== root)
          issues.push("root document registration");
      }
    } catch (error) {
      issues.push(describe(error));
    }
    return { retained, issues, ...(graphFacts && { graphFacts }) };
  }

  async function refusal(error) {
    const failed = error.ontology;
    const before = observe({ failed });
    let graph;
    try {
      graph = await manager.loadOntologyGraphFromOntologyDocument(
        new StringDocumentSource(
          "<urn:retry:C> a <http://www.w3.org/2002/07/owl#Class> .",
          { documentIRI: document.value, format: "turtle" },
        ),
      );
    } catch (retryError) {
      return {
        ...before,
        retry: { failure: describe(retryError), ...observe({ failed }) },
      };
    }
    const root = graph?.ontology;
    const retry = {
      failure: null,
      ...observe({ root, failed, graph, retry: true }),
    };
    try {
      const context = graph.documents.find((d) => d.ontology === root)?.context;
      retry.diagnostics = context?.diagnostics ?? null;
      retry.root = identity(root, context?.documentIRI?.value ?? null);
      retry.model = contents(root);
      const { format, ...metadata } = loaderFacts(
        manager.getOntologyFormat(root),
      );
      retry.format = format;
      retry.metadata = metadata;
      if (
        (failed && failed.getOntologyID().equals(root.getOntologyID())) ||
        !retryMatches({ ...before, retry })
      )
        retry.issues.push("unexpected retry identity or model");
    } catch (observationError) {
      retry.issues.push(describe(observationError));
    }
    return { ...before, retry };
  }
  return { observe, refusal };
}
