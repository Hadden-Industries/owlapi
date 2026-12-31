/** Model evidence from public tuples only, independent of the installed writer. */
import { diagnosticIdentity } from "./failure-outcome.mjs";
import { createHash } from "node:crypto";

const digest = (text) => createHash("sha256").update(text).digest("hex");

// Keep fixed-size hashes in the sort, not a second serialized ontology.
function sortedDigest(hashes) {
  const hash = createHash("sha256");
  for (const value of hashes.sort()) hash.update(value);
  return hash.digest("hex");
}

// Number references by their occurrences, never by a fresh parser scope.
// Source labels only break ties. DEC-171 requires structural comparison for
// differing digests, including unresolved symmetries after relabelling.
function referenceIndex(blankKind) {
  const labels = new Map();
  const pending = [];

  function collect(tuple, context, hashes) {
    const references = [];
    const shape = JSON.stringify(tuple, (_, part) => {
      if (!Array.isArray(part) || part[0] !== blankKind) return part;
      // Scoped identity is needed only during collection, never in the result.
      const key = digest(JSON.stringify(part));
      if (!labels.has(key))
        labels.set(key, { tie: digest(part.at(-1)), uses: [] });
      references.push(labels.get(key));
      return [blankKind];
    });
    const hash = digest(shape);
    if (!references.length) hashes.push(hash);
    else {
      references.forEach((label, index) =>
        label.uses.push(digest(JSON.stringify([context, hash, index]))),
      );
      pending.push({ hash, references, hashes });
    }
  }

  function finish() {
    const individuals = [...labels.values()];
    for (const label of individuals)
      label.order = sortedDigest(label.uses) + label.tie;
    individuals.sort((a, b) =>
      a.order < b.order ? -1 : a.order > b.order ? 1 : 0,
    );
    individuals.forEach((label, id) => {
      label.id = id;
    });
    for (const { hash, references, hashes } of pending)
      hashes.push(
        digest(JSON.stringify([hash, references.map(({ id }) => id)])),
      );
  }

  return { collect, finish };
}

function rdfTerm({ termType, value, datatype, language, direction }) {
  return termType === "Literal"
    ? [termType, value, datatype.value, language, direction ?? null]
    : [termType, value];
}

// RDF metadata blank labels are local to one parse, independent of OWL identities.
function unparsedOutcome(format) {
  const metadata = format?.getOntologyLoaderMetaData();
  if (!metadata) return null;
  const blanks = referenceIndex("BlankNode");
  const hashes = [];
  for (const { subject, predicate, object } of metadata.getUnparsedTriples())
    blanks.collect(
      [rdfTerm(subject), rdfTerm(predicate), rdfTerm(object)],
      "triple",
      hashes,
    );
  blanks.finish();
  return sortedDigest(hashes);
}

function collectDocument(ontology, isRoot, individuals, manager, contexts) {
  const { ontologyIRI, versionIRI } = ontology.getOntologyID();
  const declarations = [];
  for (const { iri } of ontology.getImportsDeclarations())
    declarations.push(digest(JSON.stringify(iri.value)));
  const context = contexts?.get(ontology);
  const document = digest(
    JSON.stringify([
      isRoot,
      context?.documentIRI.value ?? null,
      (context?.diagnostics ?? []).map((details) =>
        diagnosticIdentity({ category: details.code, details }),
      ),
      ontologyIRI?.value ?? null,
      versionIRI?.value ?? null,
      sortedDigest(declarations),
      unparsedOutcome(manager.getOntologyFormat(ontology)),
    ]),
  );
  const axioms = [];
  const annotations = [];
  for (const value of ontology.getAxioms())
    individuals.collect(value.toStructuralTuple(), document + "axiom", axioms);
  for (const value of ontology.getAnnotations())
    individuals.collect(
      value.toStructuralTuple(),
      document + "annotation",
      annotations,
    );

  return () =>
    digest(document + sortedDigest(axioms) + sortedDigest(annotations));
}

/** Resolve OWL references across the whole closure before hashing any document. */
export function modelOutcome(root, closure, manager, contexts) {
  const individuals = referenceIndex("OWLAnonymousIndividual");
  const rootOutcome = collectDocument(
    root,
    true,
    individuals,
    manager,
    contexts,
  );
  const imports = [];
  for (const member of closure)
    if (member !== root)
      imports.push(
        collectDocument(member, false, individuals, manager, contexts),
      );
  individuals.finish();
  return digest(
    rootOutcome() + sortedDigest(imports.map((outcome) => outcome())),
  );
}
