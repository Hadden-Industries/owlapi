import { documentIdentity } from "../owlapi-reference/comparison-cases.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
/** Keep the frozen input independent of host paths and bind imported IRIs to their actual documents. */
export function inputDigest({ document, imports }) {
  return comparisonIdentity({
    document: documentIdentity(document),
    imports: imports.map((entry) => ({
      ontologyIRI: entry.ontologyIRI,
      ...documentIdentity(entry),
    })),
  });
}
