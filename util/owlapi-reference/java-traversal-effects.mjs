import { isDeepStrictEqual } from "node:util";
import {
  IRI,
  OWL2DLProfile,
  OWLOntology,
  OWLOntologyStateError,
  StringDocumentSource,
} from "../../index.js";
import { ManagedOntologyIndex } from "../../internal/loading/managedOntologyIndex.js";
import { mergeDiagnosticMatches } from "./java-traversal-diagnostics.mjs";
import {
  completeProfile,
  traversalProfile,
} from "./java-traversal-profile.mjs";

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
    rejectedContents: id ? contents(rejected) : null,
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

/** Keep missing manager metadata distinguishable from a successful empty graph. */
export function loaderFacts(format) {
  const metadata = format?.getOntologyLoaderMetaData?.();
  return {
    format: format?.key ?? null,
    tripleCount: metadata?.getTripleCount() ?? null,
    headerState: metadata?.getHeaderState() ?? null,
    unparsed: metadata?.getUnparsedTriples() ?? null,
    guessedDeclarations: metadata?.getGuessedDeclarations() ?? null,
  };
}

// The fixed Turtle inputs have four or five prefix lines, the retry has
// none. Only the XML fixture uses namespace keys with trailing colons and
// has no dataset selection. Derive these expectations from the input.
function expectedContext({ documentIRI, text }) {
  const xml = text.startsWith("<rdf:RDF ");
  const declarations = xml
    ? /xmlns:(\w+)='([^']+)'/g
    : /^@prefix (\w*): <([^>]+)> \./gm;
  const prefixes = Object.fromEntries(
    Array.from(text.matchAll(declarations), ([, name, iri]) => [
      xml ? name + ":" : name,
      iri,
    ]),
  );
  return {
    documentIRI,
    prefixes,
    ...(!xml && {
      merged: true,
      selectedGraph: { termType: "DefaultGraph", value: "" },
    }),
  };
}

function documentContext(context) {
  const graph = context?.selectedGraph;
  return {
    documentIRI:
      context?.documentIRI instanceof IRI ? context.documentIRI.value : null,
    prefixes: context?.prefixes ? { ...context.prefixes } : null,
    ...(context && "merged" in context && { merged: context.merged }),
    ...(context &&
      "selectedGraph" in context && {
        selectedGraph: graph && {
          termType: graph.termType,
          value: graph.value,
        },
      }),
  };
}

/** Recheck the returned document against the manager's separate receipt.
 * The two observations share a blank-node scope, so compare exact terms.
 */
export function returnedMetadataMatches(actual, request) {
  return (
    actual.documentIRI === request.documentIRI &&
    isDeepStrictEqual(actual.graphFacts?.context, expectedContext(request)) &&
    sameLoader(actual.graphFacts?.loader, actual)
  );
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
function returnedGraph(manager, graph, root, request, imported, issues) {
  const { importsClosure } = graph;
  const documents = Array.isArray(graph.documents) ? graph.documents : [];
  // An unrelated document cannot supply the returned root's metadata.
  const entry = documents.find((d) => d?.ontology === root);
  if (
    graph.ontology !== root ||
    documents.length !== 1 ||
    entry?.context?.documentIRI?.value !== request.documentIRI
  )
    issues.push("graph documents");
  const context = documentContext(entry?.context);
  if (!isDeepStrictEqual(context, expectedContext(request)))
    issues.push("graph context");
  const loader = loaderFacts(entry?.context?.format);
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
    context,
    loader,
    documents: documents.map((d) =>
      d?.ontology
        ? identity(d.ontology, d.context?.documentIRI?.value ?? null)
        : null,
    ),
    importsClosure: importsClosure.map((o) =>
      identity(
        o,
        o === root
          ? request.documentIRI
          : (o.getOntologyID().ontologyIRI?.value ?? null),
      ),
    ),
  };
}

export const retryText =
  "<urn:retry:C> a <http://www.w3.org/2002/07/owl#Class> .";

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
    completeProfile(retry.profile) &&
    retry.profile.inProfile &&
    retry.profile.members.length === 1 &&
    retry.profile.members[0].ontologyIRI === root.ontologyIRI &&
    retry.profile.members[0].versionIRI === root.versionIRI &&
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
      context: expectedContext({
        documentIRI: root.documentIRI,
        text: retryText,
      }),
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
        if (manager.getOntologyFormat(o) !== undefined)
          issues.push("preload format " + documentIRI);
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
          retry ? { documentIRI: document.value, text: retryText } : request,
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

  async function refusal(error, source) {
    const failed = error.ontology;
    const before = observe({ failed });
    let graph;
    try {
      graph = await manager.loadOntologyGraphFromOntologyDocument(
        source ??
          new StringDocumentSource(retryText, {
            documentIRI: document.value,
            format: "turtle",
          }),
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
      const context = graph.documents?.find(
        (d) => d?.ontology === root,
      )?.context;
      retry.diagnostics = context?.diagnostics ?? null;
      retry.root = identity(root, context?.documentIRI?.value ?? null);
      retry.model = contents(root);
      const { format, ...metadata } = loaderFacts(
        manager.getOntologyFormat(root),
      );
      retry.format = format;
      retry.metadata = metadata;
      const checker = new OWL2DLProfile({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      retry.profile = traversalProfile(await checker.checkOntology(root), root);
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
  return { initialIssues: Object.freeze(initialIssues), observe, refusal };
}
