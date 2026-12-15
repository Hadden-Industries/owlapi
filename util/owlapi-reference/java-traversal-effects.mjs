import { isDeepStrictEqual } from "node:util";
import {
  IRI,
  OWLOntology,
  OWLOntologyStateError,
  StringDocumentSource,
} from "../../index.js";
import { ManagedOntologyIndex } from "../../internal/loading/managedOntologyIndex.js";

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

// For the sealed traversal fixtures only. Each existing ontology is a named
// empty registration. No root adds a separately loaded document.
// Keep pre-retry registrations distinct from the retry result. A secondary
// refusal must never replace the original error in the traversal ledger.
export function managerEffects(manager, preloaded, request, index) {
  const factory = manager.getOWLDataFactory();
  const document = IRI.create(request.documentIRI);
  const original = preloaded.map((o, n) => ({
    o,
    id: o.getOntologyID(),
    documentIRI: request.preload[n],
    model: contents(o),
  }));

  function observe({ root, failed } = {}) {
    const issues = [];
    const retained = [];
    try {
      if (original.length !== request.preload.length)
        issues.push("preload count");
      for (const { o, id, documentIRI, model } of original) {
        if (manager.getOntology(id) !== o) {
          issues.push("preload identity " + documentIRI);
          continue;
        }
        retained.push(identity(o, documentIRI));
        if (
          o.getOntologyID() !== id ||
          id.ontologyIRI?.value !== documentIRI ||
          id.versionIRI ||
          !isDeepStrictEqual(contents(o), model) ||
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
          manager.getOntology(root.getOntologyID()) !== root
        )
          issues.push("root identity");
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
    return { retained, issues };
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
    const retry = { failure: null, ...observe({ root, failed }) };
    try {
      const actualIRI =
        graph.documents.find((d) => d.ontology === root)?.context.documentIRI
          ?.value ?? null;
      retry.root = identity(root, actualIRI);
      retry.model = contents(root);
      const declaration = factory.getOWLDeclarationAxiom(
        factory.getOWLClass(IRI.create("urn:retry:C")),
      );
      if (
        graph.documents.length !== 1 ||
        actualIRI !== document.value ||
        retry.root.ontologyIRI !== null ||
        retry.root.versionIRI !== null ||
        (failed && failed.getOntologyID().equals(root.getOntologyID())) ||
        !isDeepStrictEqual(retry.model, {
          axioms: [declaration.toStructuralTuple()],
          annotations: [],
          imports: [],
        }) ||
        !isolated(manager, root) ||
        manager
          .getOntologyFormat(root)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples().length
      )
        retry.issues.push("unexpected retry identity or model");
    } catch (observationError) {
      retry.issues.push(describe(observationError));
    }
    return { ...before, retry };
  }
  return { observe, refusal };
}
