import { VerificationError } from "./load-observation.mjs";
import {
  comparisonIdentity,
  matchesOntologyClosure,
} from "../owlapi-reference/comparison-evidence.mjs";

function identity(member) {
  const { ontologyIRI, versionIRI } = member.getOntologyID();
  return {
    ontologyIRI: ontologyIRI?.value ?? null,
    versionIRI: versionIRI?.value ?? null,
  };
}

// The public graph is available only in the untimed precheck. Bind each
// document to its actual ontology before accepting document-local diagnostics.
function checkGraph(
  { documents, importsClosure },
  root,
  closure,
  rootIRI,
  required,
) {
  const contexts = new Map();
  const remaining = new Set(required.keys());
  const members = [...importsClosure];
  if (
    members.length !== closure.size ||
    new Set(members).size !== closure.size ||
    members.some((member) => !closure.has(member))
  )
    throw new VerificationError(
      "graph-closure",
      "Graph closure differs from manager closure",
    );
  for (const { ontology, context } of documents) {
    const iri = context.documentIRI.value;
    if (
      !closure.has(ontology) ||
      contexts.has(ontology) ||
      (ontology === root ? iri !== rootIRI : !remaining.delete(iri))
    )
      throw new VerificationError(
        "graph-document",
        "Unexpected graph document",
      );
    if (ontology !== root && !matchesMember(ontology, required.get(iri)))
      throw new VerificationError(
        "graph-member",
        "Graph member differs from fixture",
      );
    contexts.set(ontology, context);
  }
  if (contexts.size !== closure.size || remaining.size)
    throw new VerificationError("incomplete-graph", "Incomplete graph");
  return contexts;
}

function matchesMember(member, entry) {
  const { ontologyIRI, versionIRI } = identity(member);
  return (
    (!entry.declaredOntologyIRI || entry.declaredOntologyIRI === ontologyIRI) &&
    (!entry.declaredVersionIRI || entry.declaredVersionIRI === versionIRI)
  );
}

/** Prove the mapped documents were requested and read in this load. An
 * already loaded ontology can satisfy another declaration without a lookup.
 * Omit unused catalogue alternatives and count each document only once. */
export function importEvidence(
  request,
  { ontology: root, evidence, graph },
  closure,
) {
  const { document, imports, requiredImportClosure } = request;
  const members = [...closure];
  if (!matchesMember(root, document))
    throw new VerificationError("root-identity", "Root differs from fixture");
  if (
    !closure.has(root) ||
    (requiredImportClosure &&
      !matchesOntologyClosure(members.map(identity), requiredImportClosure))
  )
    throw new VerificationError(
      "ontology-closure",
      "Unexpected ontology closure",
    );
  const catalogue = new Map(imports.map((entry) => [entry.ontologyIRI, entry]));
  const required = new Map();
  const declarations = new Set();
  const edges = [];
  for (const member of members) {
    for (const { iri } of member.getImportsDeclarations()) {
      declarations.add(iri.value);
      edges.push(comparisonIdentity([identity(member), iri.value]));
      const entry = catalogue.get(iri.value);
      if (entry && entry.documentIRI !== document.documentIRI)
        required.set(entry.documentIRI, entry);
      else if (
        imports.length &&
        !entry &&
        !members.some((other) => {
          const id = identity(other);
          return id.ontologyIRI === iri.value || id.versionIRI === iri.value;
        })
      )
        throw new VerificationError(
          "unmapped-import",
          "Unmapped import declaration",
        );
    }
  }
  if (
    required.size !== closure.size - 1 ||
    (imports.length && !Array.isArray(request.requiredDocuments)) ||
    request.requiredDocuments?.some((iri) => !required.has(iri))
  )
    throw new VerificationError("missing-import", "Missing required import");
  const mapped = new Set();
  for (const { ontologyIRI, documentIRI } of evidence.mappings) {
    if (
      !declarations.has(ontologyIRI) ||
      !documentIRI ||
      catalogue.get(ontologyIRI)?.documentIRI !== documentIRI
    )
      throw new VerificationError(
        "import-mapping",
        "Unexpected import mapping",
      );
    mapped.add(documentIRI);
  }
  const reads = new Set(evidence.reads);
  if (
    evidence.pending ||
    !reads.delete(document.documentIRI) ||
    reads.size !== required.size
  )
    throw new VerificationError(
      "acquisition",
      "Unexpected document acquisition",
    );
  for (const [iri, entry] of required) {
    if (
      !mapped.has(iri) ||
      !reads.has(iri) ||
      !members.some((member) => member !== root && matchesMember(member, entry))
    )
      throw new VerificationError(
        "mapped-document",
        "Missing mapped document or identity",
      );
  }
  const contexts = graph
    ? checkGraph(graph, root, closure, document.documentIRI, required)
    : undefined;
  return {
    contexts,
    acquisition: acquisitionDigest(identity(root), edges, evidence),
  };
}

/** The live traversal and catalogue-based trial check bind the same facts. */
export function acquisitionDigest(root, edges, { mappings, reads }) {
  return comparisonIdentity({
    root,
    declarations: edges.toSorted(),
    mappings: mappings.map(comparisonIdentity).sort(),
    reads: reads.toSorted(),
  });
}
