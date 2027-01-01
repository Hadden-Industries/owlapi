import {
  balancedTransport,
  documentIdentity,
  javaProfile,
  measurementCases,
} from "../owlapi-reference/comparison-cases.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";

function pinnedDocument(entry) {
  return {
    ...documentIdentity(entry),
    declaredOntologyIRI: entry.declaredOntologyIRI ?? null,
    declaredVersionIRI: entry.declaredVersionIRI ?? null,
  };
}

/** Keep the frozen input independent of host paths and bind imported IRIs to their actual documents. */
export function inputDigest({
  document,
  imports,
  requiredDocuments = [],
  requiredImportClosure = null,
}) {
  return comparisonIdentity({
    document: pinnedDocument(document),
    requiredDocuments,
    requiredImportClosure,
    imports: imports.map((entry) => ({
      ontologyIRI: entry.ontologyIRI,
      ...pinnedDocument(entry),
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

// Resolve declarations before an import alias replaces the catalogue lookup IRI.
function fixtureDocument(fixture) {
  return {
    ...documentIdentity(fixture),
    declaredOntologyIRI:
      fixture.declaredOntologyIRI ?? fixture.ontologyIRI ?? null,
    declaredVersionIRI: fixture.declaredVersionIRI ?? null,
  };
}

// The paired worker applies only jsLoaderOptions to the profile defaults.
// Make the two required import fields explicit in the portable load identity.
// Remote IRIs still go through comparison-load's exact offline mapper.
export function pairedLoaderOptions(definition) {
  return {
    remoteImports: definition.behaviorProfileId === javaProfile,
    missingImportHandling: "throw",
    ...definition.jsLoaderOptions,
  };
}

/** Preserve historical selector admission while passing the actual mode to the JS loader. */
function select(
  { fixture, profile, parsingMode, metric },
  catalogue,
  n,
  pairedCorpus,
) {
  if (!["preserve", "compatible", "strict"].includes(parsingMode))
    throw Error("Unknown parsing mode " + parsingMode);
  const [entry] = measurementCases(
    {
      ...(pairedCorpus && { suite: "paired-corpus" }),
      input: fixture,
      profile,
      scenario: "direct-load",
      imports: "mapped",
      ...(parsingMode === "preserve" ? {} : { parsingMode }),
    },
    catalogue,
  );
  const document = fixtureDocument(entry.input);
  const imports = entry.imports.map(([ontologyIRI, member]) => ({
    ontologyIRI,
    ...fixtureDocument(member),
  }));
  const mapped = imports.length > 0;
  const request = {
    document,
    imports,
    // measurementCases recursively visits only the mapped fixture dependencies.
    // Multiple aliases (and cycles back to the root) add no document.
    requiredDocuments: [
      ...new Set(imports.map(({ documentIRI }) => documentIRI)),
    ]
      .filter((iri) => iri !== document.documentIRI)
      .sort(),
    requiredImportClosure:
      entry.definition.requiredImportClosure ??
      entry.input.verification?.expectedClosure ??
      null,
    behaviorProfileId: profile,
    parsingMode,
    sourceTransport: balancedTransport(entry, "auto"),
    loaderOptions: pairedCorpus
      ? pairedLoaderOptions(entry.definition)
      : {
          ...entry.definition.jsLoaderOptions,
          remoteImports: mapped,
          missingImportHandling: mapped ? "throw" : "diagnostic",
        },
  };
  const row = {
    t: "case",
    n,
    fixture: entry.input.id,
    metric,
    ...loadingInputs(request),
    share: 1,
  };
  return { row, request, entry };
}

// Synchronous selection from an already admitted catalogue. In-memory
// projection must never open the optional benchmark fixture inventory.
export function selectCatalogueLoads(
  requested,
  rules,
  catalogue,
  pairedCorpus = false,
) {
  const spellings = new Map();
  const selected = [];
  let caseBytes = 0;
  for (const item of requested) {
    const selection = select(
      item,
      catalogue,
      selected.length + 1,
      pairedCorpus,
    );
    const { fixture } = selection.row;
    if (spellings.has(fixture) && spellings.get(fixture) !== item.fixture)
      throw Error("Duplicate benchmark fixture selection " + fixture);
    spellings.set(fixture, item.fixture);
    caseBytes += Buffer.byteLength(JSON.stringify(selection.row)) + 1;
    if (caseBytes > rules.maxRunBytes) throw Error("Run exceeds size limit");
    selected.push(selection);
  }
  return { catalogue, selected };
}
