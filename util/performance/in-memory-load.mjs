/** One native operation of the 320-load preset, in an already isolated worker. */
import { sampleEventLoop } from "../benchmarkSampling.mjs";
import { prepareInMemoryComparisonLoad } from "../owlapi-reference/comparison-load.mjs";
import { importEvidence } from "./import-evidence.mjs";
import { loadingInputs } from "./input-identity.mjs";
import { observeSettings } from "./load-observation.mjs";
import { modelOutcome } from "./model-outcome.mjs";

// The caller installs the worker's offline clients before importing the subject
// and passes the same log here. No attempt is harmless, even a caught failure.
export async function prepareInMemoryOperation(
  api,
  resolved,
  networkRequests,
  sample = sampleEventLoop,
) {
  function checkOffline() {
    if (!Array.isArray(networkRequests) || networkRequests.length)
      throw Error("In-memory load requires offline execution");
  }
  checkOffline();
  const request = structuredClone(resolved);
  const { imports, requiredDocuments, loaderOptions, requiredImportClosure } =
    request;
  const mapped = imports.length > 0;
  const expected = new Set(imports.map(({ documentIRI }) => documentIRI));
  expected.delete(request.document.documentIRI);
  if (
    !Array.isArray(requiredDocuments) ||
    requiredDocuments.length !== expected.size ||
    !requiredDocuments.every((iri) => expected.delete(iri)) ||
    (requiredImportClosure !== null &&
      requiredImportClosure !== undefined &&
      (!Array.isArray(requiredImportClosure) ||
        requiredImportClosure.length !== requiredDocuments.length + 1)) ||
    loaderOptions?.remoteImports !== mapped ||
    loaderOptions.missingImportHandling !== (mapped ? "throw" : "diagnostic")
  )
    throw Error("Invalid in-memory import contract");
  if (request.performance !== undefined || request.clock !== undefined)
    throw Error("Unexpected inherited measurement clock");
  request.performance = { clock: "in-memory", measurement: true };
  const prepared = await prepareInMemoryComparisonLoad(
    api,
    request,
    networkRequests,
  );
  const { loadInMemory } = prepared;
  const inputs = loadingInputs(request);
  let started = false;
  return async function run({ warmed, measured } = {}) {
    if (started) throw Error("In-memory worker already used");
    started = true;
    checkOffline();
    await loadInMemory();
    checkOffline();
    warmed?.();
    let loaded;
    const measurement = await sample(async () => {
      loaded = await loadInMemory();
    });
    // Preserve completed clocks even if subsequent package getters fail.
    if (measured) await measured(measurement);
    checkOffline();
    // The terminal turn and heap observation must precede all traversal.
    const { manager, ontology } = loaded;
    const closure = manager.getImportsClosure(ontology);
    const { acquisition } = importEvidence(request, loaded, closure);
    const { settings, matches } = observeSettings(request, prepared);
    if (!matches) throw Error("Unexpected in-memory loader settings");
    const directCounts = new Map();
    const members = [...closure].map((member) => {
      const { ontologyIRI, versionIRI } = member.getOntologyID();
      const axioms = member.getAxiomCount();
      if (!Number.isSafeInteger(axioms) || axioms < 0)
        throw Error("Invalid direct axiom count");
      directCounts.set(member, axioms);
      return {
        root: member === ontology,
        ontologyIRI: ontologyIRI?.value ?? null,
        versionIRI: versionIRI?.value ?? null,
        axioms,
        annotations: [...member.getAnnotations()].length,
      };
    });
    const model = modelOutcome(
      ontology,
      closure,
      manager,
      undefined,
      request,
      directCounts,
    );
    checkOffline();
    return { inputs, measurement, acquisition, model, members, settings };
  };
}
