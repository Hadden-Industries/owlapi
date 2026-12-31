/** Model evidence from public tuples only, independent of the installed writer. */
import { VerificationError } from "./load-observation.mjs";
import { diagnosticIdentity, rdfTerm, rdfBlank } from "./failure-outcome.mjs";
import { createHash } from "node:crypto";

import { digest, referenceIndex, searchBudget } from "./structural-outcome.mjs";

// Keep fixed-size hashes in the sort, not a second serialized ontology.
function sortedDigest(hashes) {
  const hash = createHash("sha256");
  for (const value of hashes.sort()) hash.update(value);
  return hash.digest("hex");
}

// A warning can name a blank from an unparsed triple. Diagnostic positions
// are ordered, while triples are a multiset in the same document namespace.
function collectMetadata(format, diagnostics, document, individuals) {
  const metadata = format?.getOntologyLoaderMetaData();
  const warnings = [];
  diagnostics.forEach((details, index) =>
    individuals.collectRdf(
      diagnosticIdentity(details.code, details),
      document + "warning" + index,
      warnings,
    ),
  );
  const hashes = [];
  for (const { subject, predicate, object } of metadata?.getUnparsedTriples() ??
    [])
    individuals.collectRdf(
      [rdfTerm(subject), rdfTerm(predicate), rdfTerm(object)],
      document + "triple",
      hashes,
    );
  if (!metadata) return () => [sortedDigest(warnings), null];
  const declarations = metadata
    .getGuessedDeclarations()
    .map(({ iri, entityType }) =>
      digest(JSON.stringify([iri.value, entityType])),
    );
  return () => [
    sortedDigest(warnings),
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
  index,
  manager,
  contexts,
  request,
  reported,
) {
  const individuals = index.document(rdfBlank);
  const { ontologyIRI, versionIRI } = ontology.getOntologyID();
  const declarations = [];
  for (const { iri } of ontology.getImportsDeclarations())
    declarations.push(digest(JSON.stringify(iri.value)));
  const context = contexts?.get(ontology);
  const document = digest(
    JSON.stringify([
      isRoot,
      context?.documentIRI.value ?? null,
      ontologyIRI?.value ?? null,
      versionIRI?.value ?? null,
      sortedDigest(declarations),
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
  const metadata = collectMetadata(
    manager.getOntologyFormat(ontology),
    context?.diagnostics ?? [],
    document,
    individuals,
  );
  return () =>
    digest(
      document +
        digest(JSON.stringify(metadata())) +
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
  const individuals = referenceIndex(searchBudget());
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
