import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isStrictDescendantPath } from "../../scripts/release-file-utils.mjs";
import {
  requiresAnnotationWitness,
  reviewedFixtureControl,
} from "./comparison-fixtures.mjs";

export function corpusWitnessLimit(
  caseId,
  document,
  { behaviorProfileId, scenario, parsingMode, imports },
) {
  const policy = reviewedFixtureControl(document)?.functionalWitness;
  if (
    policy &&
    behaviorProfileId === policy.behaviorProfileId &&
    scenario === policy.scenario &&
    Array.isArray(imports) &&
    imports.length === policy.importCount &&
    policy.cases.some(
      (row) => row.caseId === caseId && row.parsingMode === parsingMode,
    )
  )
    return policy.maxOutputBytes;
}

/** The worker independently verifies the controller's request. */
export function requestedWitnessLimit(request) {
  const limit = request.functionalWitnessLimit;
  if (limit === undefined) return;
  if (
    request.input !== request.document?.id ||
    limit !== corpusWitnessLimit(request.caseId, request.document, request)
  )
    throw Error(
      "The requested output limit is outside the reviewed corpus case",
    );
  return limit;
}

export function observeAnnotationWitness(ontology, { input, document }) {
  const policy = reviewedFixtureControl(document)?.annotationWitness;
  if (input !== document?.id && policy)
    throw Error("The requested witness does not match the document");
  if (!policy && requiresAnnotationWitness(input))
    throw Error("The comparison control document changed");
  if (!policy) return {};
  const { property, domain, value, annotation } = policy;
  const iriValue = (iri) => iri?.value ?? null;
  const witnesses = { domain: false, publisherValue: false };
  for (const axiom of ontology.getAxioms()) {
    if (
      axiom.kind === "OWLAnnotationPropertyDomainAxiom" &&
      iriValue(axiom.property.iri) === property &&
      iriValue(axiom.domain) === domain
    ) {
      witnesses.domain = true;
    }
    if (
      axiom.kind === "OWLAnnotationAssertionAxiom" &&
      iriValue(axiom.property.iri) === annotation &&
      iriValue(axiom.subject) === property &&
      iriValue(axiom.value) === value
    ) {
      witnesses.publisherValue = true;
    }
  }
  return witnesses;
}

/** Bind a matched observation to the exact model consumed by the Java oracle. */
export function assertFunctionalWitnessObservation(
  witness,
  limit,
  structureMatched,
) {
  if (witness?.maxOutputBytes !== limit)
    throw Error(
      "The Functional witness differs from the corpus output allowance",
    );
  if (limit === undefined) return;

  const completed = witness.status === "completed";
  if (
    (!completed && (structureMatched || witness.artifact !== undefined)) ||
    (completed &&
      (witness.artifact?.name !== "js-model.ofn" ||
        witness.artifact.byteLength > limit))
  )
    throw Error("The Functional witness must record the bounded Java input");
}

/** Use the selected subject's storer and owner preferences for an untimed witness. */
export async function createFunctionalWitnessWriter(
  packageDirectory,
  manager,
  requestedBytes,
) {
  const root = await realpath(packageDirectory);
  const importSubject = async (relativePath) => {
    const path = await realpath(join(root, relativePath));
    if (!isStrictDescendantPath(root, path))
      throw Error("The witness writer resolved outside the selected package");
    return import(pathToFileURL(path).href);
  };
  const { resolveOntologyBehaviorDefinition } = await importSubject(
    "internal/behavior/ontologyBehaviorContext.js",
  );
  const definition = resolveOntologyBehaviorDefinition(
    manager.getBehaviorProfileId(),
  );
  const policy = definition.documentStoragePolicy;
  const maxOutputBytes = Math.max(policy.maxOutputBytes, requestedBytes);
  if (maxOutputBytes === policy.maxOutputBytes)
    return {
      maxOutputBytes,
      saveOntology: manager.saveOntology.bind(manager),
    };

  const [
    { createDefaultStorerRegistry },
    { readOntologyOwner, readOntologySnapshot },
    { readOntologyWriterConfiguration },
  ] = await Promise.all([
    importSubject("internal/storage/storerRegistry.js"),
    importSubject("model/owlOntology.js"),
    importSubject("model/owlOntologyWriterConfiguration.js"),
  ]);
  const registry = createDefaultStorerRegistry();
  const witnessDefinition = {
    ...definition,
    documentStoragePolicy: { ...policy, maxOutputBytes },
  };
  return {
    maxOutputBytes,
    saveOntology: (ontology, format, target) =>
      registry.store(
        readOntologySnapshot(ontology),
        format,
        target,
        readOntologyWriterConfiguration(
          readOntologyOwner(ontology).getOntologyWriterConfiguration(),
        ),
        witnessDefinition,
      ),
  };
}
