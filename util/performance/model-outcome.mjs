/** Model evidence from public tuples only, independent of the installed writer. */
import { createHash } from "node:crypto";

const digest = (text) => createHash("sha256").update(text).digest("hex");

// Keep fixed-size hashes in the sort, not a second serialized ontology.
function sortedDigest(hashes) {
  const hash = createHash("sha256");
  for (const value of hashes.sort()) hash.update(value);
  return hash.digest("hex");
}

function documentOutcome(ontology) {
  const { ontologyIRI, versionIRI } = ontology.getOntologyID();
  const labels = new Map();
  const pending = [];
  const axioms = [];
  const annotations = [];

  // A fresh parser scope must not change the result. Assign each individual
  // a document-local number using the shapes and positions of its occurrences.
  // Tied contexts use source labels, so differences still need the structural
  // comparison prescribed by DEC-171. Never merge equally shaped individuals.
  function collect(values, kind, hashes) {
    for (const value of values) {
      const references = [];
      const shape = JSON.stringify(value.toStructuralTuple(), (_, tuple) => {
        if (!Array.isArray(tuple) || tuple[0] !== "OWLAnonymousIndividual")
          return tuple;
        // json-identity-contract: ordered-tuple; owner: performance model outcome; reason: The type, scope and local identifier are positional and distinguish individual references within one document.
        const key = JSON.stringify(tuple);
        if (!labels.has(key)) labels.set(key, { key, uses: [] });
        references.push(labels.get(key));
        return ["OWLAnonymousIndividual"];
      });
      const hash = digest(shape);
      if (!references.length) hashes.push(hash);
      else {
        references.forEach((label, index) =>
          label.uses.push(digest(JSON.stringify([kind, hash, index]))),
        );
        pending.push({ hash, references, hashes });
      }
    }
  }

  collect(ontology.getAxioms(), "axiom", axioms);
  collect(ontology.getAnnotations(), "annotation", annotations);
  const individuals = [...labels.values()];
  for (const label of individuals)
    label.order = sortedDigest(label.uses) + label.key;
  individuals.sort((a, b) =>
    a.order < b.order ? -1 : a.order > b.order ? 1 : 0,
  );
  individuals.forEach((label, id) => {
    label.id = id;
  });
  for (const { hash, references, hashes } of pending)
    hashes.push(digest(JSON.stringify([hash, references.map(({ id }) => id)])));

  return digest(
    JSON.stringify([
      ontologyIRI?.value ?? null,
      versionIRI?.value ?? null,
      [...ontology.getImportsDeclarations()].map(({ iri }) => iri.value).sort(),
      sortedDigest(axioms),
      sortedDigest(annotations),
    ]),
  );
}

/** Bind the root separately from its unordered transitive imports. */
export function modelOutcome(root, closure) {
  const imports = [];
  for (const member of closure)
    if (member !== root) imports.push(documentOutcome(member));
  return digest(documentOutcome(root) + sortedDigest(imports));
}
