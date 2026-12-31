import { documentIdentity } from "../owlapi-reference/comparison-cases.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
/** Keep the frozen input independent of host paths and bind imported IRIs to their actual documents. */
export function inputDigest({
  document,
  imports,
  requiredDocuments = [],
  requiredImportClosure = null,
}) {
  return comparisonIdentity({
    document: documentIdentity(document),
    requiredDocuments,
    requiredImportClosure,
    imports: imports.map((entry) => ({
      ontologyIRI: entry.ontologyIRI,
      declaredOntologyIRI: entry.declaredOntologyIRI ?? null,
      declaredVersionIRI: entry.declaredVersionIRI ?? null,
      ...documentIdentity(entry),
    })),
  });
}

/** Bind all public loading inputs without retaining local paths or sharing mutable options. */
export function loadingInputs(request) {
  return {
    input: inputDigest(request),
    profile: request.behaviorProfileId,
    parsingMode: request.parsingMode,
    sourceTransport: request.sourceTransport,
    loaderOptions: { ...request.loaderOptions },
  };
}
