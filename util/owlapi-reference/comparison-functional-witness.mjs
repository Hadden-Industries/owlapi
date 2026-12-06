import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isStrictDescendantPath } from "../../scripts/release-file-utils.mjs";

/** Select the allowance for the two pinned, import-free ICEO corpus loads. */
export function iceoCorpusWitnessLimit(
  caseId,
  document,
  { behaviorProfileId, scenario, parsingMode, imports },
) {
  if (
    ((parsingMode === "compatible" &&
      caseId ===
        "06ce3d9156e894b423935ebfaee2302bf32adb4c33e9e1cde06bd6a6cdea213b") ||
      (parsingMode === "strict" &&
        caseId ===
          "2f06c85120f0ee524bc4f02e3b7d9fbc48e8de7bd4af928cfd138dcf705df2f8")) &&
    document?.id === "obo-iceo" &&
    document.sha256 ===
      "b647e59b45ce38ddd30c06213058d9a58164b20a73dbf297e7b327a93c8c7f51" &&
    document.documentIRI === "http://purl.obolibrary.org/obo/iceo.owl" &&
    document.syntax === "rdfxml" &&
    behaviorProfileId === "normative-v1" &&
    scenario === "direct-load" &&
    imports?.length === 0
  )
    return 128 * 1024 ** 2;
}

/** Bind a matched ICEO observation to the exact model consumed by the Java oracle. */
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
    throw Error(
      "The ICEO Functional witness must record the bounded Java input",
    );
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
