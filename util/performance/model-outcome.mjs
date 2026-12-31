/** Model evidence from public tuples only, independent of the installed writer. */
import { VerificationError } from "./load-observation.mjs";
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
function metadataOutcome(format) {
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
  const declarations = metadata
    .getGuessedDeclarations()
    .map(({ iri, entityType }) =>
      digest(JSON.stringify([iri.value, entityType])),
    );
  return [
    metadata.getHeaderState(),
    metadata.getTripleCount(),
    sortedDigest(declarations),
    sortedDigest(hashes),
  ];
}

// Retained source values may refer to individuals in the reconstructed model.
// Resolve them through the same closure-wide index, including parsed arity keys.
function collectSource(source, request, document, individuals) {
  const hashes = [];
  if (source === undefined) {
    if (
      request.behaviorProfileId === "normative-v1" &&
      request.parsingMode === "preserve"
    )
      throw new VerificationError(
        "missing-preserve",
        "Missing preserve structure",
      );
    return hashes;
  }
  const { version, policy, roles, arityWitnesses, statements, expressions } =
    source;
  // The Java profile can publish the parser's RDF structure directly,
  // without the normative manager's versioned arity evidence.
  const parserOnly =
    request.behaviorProfileId === "java-owlapi-5.5.1" &&
    version === undefined &&
    policy === undefined &&
    arityWitnesses === undefined;
  if (
    (!parserOnly &&
      (version !== 1 ||
        policy !== "preserve" ||
        !Array.isArray(arityWitnesses))) ||
    ![roles, statements, expressions].every(Array.isArray)
  )
    throw new VerificationError(
      "invalid-preserve",
      "Invalid preserve structure",
    );
  const collect = (tuple) =>
    individuals.collect(tuple, document + "source", hashes);
  collect(["structure", version, policy]);
  for (const { iri, subject, type, origin } of roles)
    collect([
      "role",
      iri ?? null,
      subject?.toStructuralTuple() ?? null,
      type,
      origin,
    ]);
  for (const {
    structuralKey,
    kind,
    field,
    minimum,
    originalCount,
  } of arityWitnesses ?? [])
    collect([
      "arity",
      JSON.parse(structuralKey),
      kind,
      field,
      minimum,
      originalCount,
    ]);
  for (const { subject, predicate, object, annotations } of statements)
    collect([
      "statement",
      subject.toStructuralTuple(),
      predicate.toStructuralTuple(),
      object.toStructuralTuple(),
      annotations.map((value) => value.toStructuralTuple()),
    ]);
  for (const value of expressions)
    collect(["expression", value.toStructuralTuple()]);
  return hashes;
}

function collectDocument(
  ontology,
  isRoot,
  individuals,
  manager,
  contexts,
  request,
  reported,
) {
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
      metadataOutcome(manager.getOntologyFormat(ontology)),
    ]),
  );
  const axioms = [];
  const annotations = [];
  let count = 0;
  for (const value of ontology.getAxioms()) {
    count++;
    individuals.collect(value.toStructuralTuple(), document + "axiom", axioms);
  }
  if (count !== (reported ?? ontology.getAxiomCount()))
    throw new VerificationError(
      "contradictory-count",
      "Incorrect direct axiom count",
    );
  for (const value of ontology.getAnnotations())
    individuals.collect(
      value.toStructuralTuple(),
      document + "annotation",
      annotations,
    );

  const source = context
    ? collectSource(context.sourceStructure, request, document, individuals)
    : [];
  return () =>
    digest(
      document +
        sortedDigest(axioms) +
        sortedDigest(annotations) +
        sortedDigest(source),
    );
}

/** Resolve OWL references across the whole closure before hashing any document. */
export function modelOutcome(
  root,
  closure,
  manager,
  contexts,
  request = {},
  directCounts,
) {
  const individuals = referenceIndex("OWLAnonymousIndividual");
  const rootOutcome = collectDocument(
    root,
    true,
    individuals,
    manager,
    contexts,
    request,
    directCounts?.get(root),
  );
  const imports = [];
  for (const member of closure)
    if (member !== root)
      imports.push(
        collectDocument(
          member,
          false,
          individuals,
          manager,
          contexts,
          request,
          directCounts?.get(member),
        ),
      );
  individuals.finish();
  return digest(
    rootOutcome() + sortedDigest(imports.map((outcome) => outcome())),
  );
}
