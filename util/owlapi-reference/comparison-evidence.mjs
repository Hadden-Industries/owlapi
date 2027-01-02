import { createHash, randomUUID } from "node:crypto";
import { link, open, readFile, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { canonicalJson } from "../../scripts/canonical-json.mjs";

export const sha256 = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");

export const comparisonIdentity = (value) => sha256(canonicalJson(value));

/** Order freshly collected path/hash pairs by installed path, independently
 * of filesystem traversal order or Git tree ordering. */
export function sortedInstallation(files) {
  return files.sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1));
}

export const signedPackageLocation = "node_modules/owlapi";

/** Signed exports have no runtime dependencies. Rebuild the same installed
 * path/hash pairs from Git entries at admission or SOURCE files at replay. */
export function signedInstallationFiles(files) {
  return sortedInstallation(
    files.map(({ path, sha256 }) => [
      signedPackageLocation + "/" + path,
      sha256,
    ]),
  );
}

/** Read the literal method roster from its own Git revision without executing historical JS. */
export function measuredMethodPaths(source) {
  const match =
    /^const\s+comparisonInputs\s*=\s*(\[(?:\s*"(?:\.{1,2}\/)[a-zA-Z0-9._/-]+"\s*,?)*\s*\]);/mu.exec(
      source,
    );
  if (!match || source.match(/\bconst\s+comparisonInputs\b/gu)?.length !== 1)
    throw Error(
      "A recoverable comparison method needs its declared input roster",
    );
  const paths = JSON.parse(match[1].replace(/,\s*\]$/u, "]"));
  if (
    !paths.includes("./compare-java-js.mjs") ||
    new Set(paths).size !== paths.length
  )
    throw Error("Invalid measured comparison method roster");
  return paths;
}

// Repository-relative measured inputs. The declaration is also the replay
// format. Read its Git bytes as data, preserving path spelling and order.
// Checkout parser implementations are bound separately as the subject.
const measuredInputs = [
  ".java-version",
  ".node-version",
  ".npmrc",
  "docs/compatibility/java-api-parity-decisions.json",
  "docs/compatibility/ontology-resource-limits.json",
  "docs/compatibility/profiles/java-owlapi-5.5.1/central-observations.json",
  "docs/compatibility/profiles/java-owlapi-5.5.1/evidence-manifest.json",
  "docs/compatibility/profiles/java-owlapi-5.5.1/fixture-manifest.json",
  "docs/compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json",
  "docs/compatibility/profiles/java-owlapi-5.5.1/provenance.json",
  "docs/compatibility/profiles/java-owlapi-5.5.1/provenance.schema.json",
  "docs/performance/benchmark-policy.json",
  "docs/performance/java-js-memory-budgets.json",
  "docs/performance/ontology-benchmark-fixtures.json",
  "docs/performance/parser-benchmark-policy.json",
  "docs/performance/readings/publication-1.schema.json",
  "docs/performance/readings/run-3.schema.json",
  "docs/release/owl-contract-sources.json",
  "docs/release/runtime-policy.json",
  "docs/release/support-designation.json",
  "package-lock.json",
  "package.json",
  "scripts/assert-workflow-runtime.mjs",
  "scripts/canonical-json.mjs",
  "scripts/comparison-host-lock.mjs",
  "scripts/dependency-file-access.mjs",
  "scripts/dependency-graph.mjs",
  "scripts/dependency-observation.mjs",
  "scripts/java-toolchain.mjs",
  "scripts/npm-production-graph.mjs",
  "scripts/npm-semver.mjs",
  "scripts/package-identity.mjs",
  "scripts/performance-inventory.mjs",
  "scripts/public-registry-consumer.mjs",
  "scripts/public-registry-read.mjs",
  "scripts/release-artifacts.mjs",
  "scripts/release-consumer-resolution.mjs",
  "scripts/release-controller-blob.mjs",
  "scripts/release-file-utils.mjs",
  "scripts/release-identity.mjs",
  "scripts/release-source-patches.mjs",
  "scripts/ubuntu-runner.mjs",
  "scripts/windows-runner.mjs",
  "test/consumers/browser/import-map/reference-import-map.json",
  "util/benchmark-owlapi-dl.mjs",
  "util/benchmark-owlapi-functional.mjs",
  "util/benchmark-owlapi-java-parity.mjs",
  "util/benchmark-owlapi-jsonld.mjs",
  "util/benchmark-owlapi-krss1.mjs",
  "util/benchmark-owlapi-krss2.mjs",
  "util/benchmark-owlapi-manchester.mjs",
  "util/benchmark-owlapi-nquads.mjs",
  "util/benchmark-owlapi-ntriples.mjs",
  "util/benchmark-owlapi-owl-to-rdf.mjs",
  "util/benchmark-owlapi-owlxml.mjs",
  "util/benchmark-owlapi-rdf-to-owl.mjs",
  "util/benchmark-owlapi-rdfxml.mjs",
  "util/benchmark-owlapi-trig.mjs",
  "util/benchmark-owlapi-turtle.mjs",
  "util/benchmarkEnvironment.mjs",
  "util/benchmarkParserControls.mjs",
  "util/benchmarkParserDocuments.mjs",
  "util/benchmarkParserRegistries.mjs",
  "util/benchmarkRdfWorkloads.mjs",
  "util/benchmarkSampling.mjs",
  "util/deny-network.mjs",
  "util/generate-owlapi-benchmark-fixtures.cjs",
  "util/owlapi-reference/BenchmarkPublicApiSurface.java",
  "util/owlapi-reference/ComparisonMemoryCheckpoint.java",
  "util/owlapi-reference/ExpandRdfXmlEntities.java",
  "util/owlapi-reference/ObserveCompressionContracts.java",
  "util/owlapi-reference/ObserveJsonLdTransport.java",
  "util/owlapi-reference/ObserveNetworkContracts.java",
  "util/owlapi-reference/OntologyJsonLdComparison.java",
  "util/owlapi-reference/OntologyLiteralComparison.java",
  "util/owlapi-reference/OntologyLocalityComparison.java",
  "util/owlapi-reference/OntologyParserBehaviorComparison.java",
  "util/owlapi-reference/OntologyQueryComparison.java",
  "util/owlapi-reference/OntologyReferenceContract.java",
  "util/owlapi-reference/OntologyStorageComparison.java",
  "util/owlapi-reference/OntologyStructuralComparison.java",
  "util/owlapi-reference/OntologyTransportComparison.java",
  "util/owlapi-reference/OntologyXmlProviderComparison.java",
  "util/owlapi-reference/RunImportClosureContract.java",
  "util/owlapi-reference/RunOWL2DLProfile.java",
  "util/owlapi-reference/RunOntologyComparisonCase.java",
  "util/owlapi-reference/RunOntologyParsingContract.java",
  "util/owlapi-reference/RunWithClasspath.java",
  "util/owlapi-reference/RunWriterConfigurationContract.java",
  "util/owlapi-reference/VerifyBenchmarkApiSemantics.java",
  "util/owlapi-reference/VerifyBenchmarkIoSemantics.java",
  "util/owlapi-reference/compare-behavior-observations.mjs",
  "util/owlapi-reference/compare-java-js.mjs",
  "util/owlapi-reference/compare-selected-parity.mjs",
  "util/owlapi-reference/comparison-benchmarks.mjs",
  "util/owlapi-reference/comparison-blocks.mjs",
  "util/owlapi-reference/comparison-campaign.mjs",
  "util/owlapi-reference/comparison-cases.mjs",
  "util/owlapi-reference/comparison-clock.mjs",
  "util/owlapi-reference/comparison-configuration.mjs",
  "util/owlapi-reference/comparison-envelopes.mjs",
  "util/owlapi-reference/comparison-evidence.mjs",
  "util/owlapi-reference/comparison-fixture-recovery.json",
  "util/owlapi-reference/comparison-fixtures.json",
  "util/owlapi-reference/comparison-fixtures.mjs",
  "util/owlapi-reference/comparison-format-performance.mjs",
  "util/owlapi-reference/comparison-frozen-baselines.mjs",
  "util/owlapi-reference/comparison-functional-witness.mjs",
  "util/owlapi-reference/comparison-ifcowl.mjs",
  "util/owlapi-reference/comparison-java-handoff.mjs",
  "util/owlapi-reference/comparison-java-observation.mjs",
  "util/owlapi-reference/comparison-job.mjs",
  "util/owlapi-reference/comparison-js-worker.mjs",
  "util/owlapi-reference/comparison-jsonld.mjs",
  "util/owlapi-reference/comparison-literal-construction.mjs",
  "util/owlapi-reference/comparison-load-publication.mjs",
  "util/owlapi-reference/comparison-load.mjs",
  "util/owlapi-reference/comparison-locality.mjs",
  "util/owlapi-reference/comparison-measurement.mjs",
  "util/owlapi-reference/comparison-mutation.mjs",
  "util/owlapi-reference/comparison-oracle.mjs",
  "util/owlapi-reference/comparison-parser-behavior.mjs",
  "util/owlapi-reference/comparison-performance.mjs",
  "util/owlapi-reference/comparison-profile-identity.mjs",
  "util/owlapi-reference/comparison-profile.mjs",
  "util/owlapi-reference/comparison-public-api.mjs",
  "util/owlapi-reference/comparison-query.mjs",
  "util/owlapi-reference/comparison-rdfxml-corpus.mjs",
  "util/owlapi-reference/comparison-rdfxml-expansion.mjs",
  "util/owlapi-reference/comparison-reference-captures.mjs",
  "util/owlapi-reference/comparison-release-evidence.mjs",
  "util/owlapi-reference/comparison-report-edition.mjs",
  "util/owlapi-reference/comparison-report-evidence.mjs",
  "util/owlapi-reference/comparison-report-git.mjs",
  "util/owlapi-reference/comparison-report-source-text.mjs",
  "util/owlapi-reference/comparison-report-versions.mjs",
  "util/owlapi-reference/comparison-resolution.mjs",
  "util/owlapi-reference/comparison-scoped-swrl.mjs",
  "util/owlapi-reference/comparison-statistics.mjs",
  "util/owlapi-reference/comparison-storage.mjs",
  "util/owlapi-reference/comparison-subject.mjs",
  "util/owlapi-reference/comparison-transport.mjs",
  "util/owlapi-reference/comparison-verdicts.mjs",
  "util/owlapi-reference/comparison-writer-fixtures.mjs",
  "util/owlapi-reference/comparison-writer.mjs",
  "util/owlapi-reference/comparison-xml-provider.mjs",
  "util/owlapi-reference/fixtures/manchester/phase3-structural.omn",
  "util/owlapi-reference/fixtures/storage/rdfxml-refinements.ofn",
  "util/owlapi-reference/historical-reference-distribution.mjs",
  "util/owlapi-reference/java-helper-build-cache.mjs",
  "util/owlapi-reference/pinned-version.json",
  "util/owlapi-reference/profile-authority-amendments.mjs",
  "util/owlapi-reference/profiling/ReadLoadRecording.java",
  "util/owlapi-reference/profiling/js-stages.mjs",
  "util/owlapi-reference/profiling/ontology-loads.mjs",
  "util/owlapi-reference/profiling/profile-inputs.mjs",
  "util/owlapi-reference/profiling/profile-load-worker.mjs",
  "util/owlapi-reference/profiling/profile-witness.mjs",
  "util/owlapi-reference/profiling/results.mjs",
  "util/owlapi-reference/profiling/v8-samples.mjs",
  "util/owlapi-reference/profiling/webvowl-operations.mjs",
  "util/owlapi-reference/profiling/webvowl-profile.mjs",
  "util/owlapi-reference/reference-publication-catalogue.json",
  "util/owlapi-reference/replay-behavior-research.mjs",
  "util/owlapi-reference/replay-selected-parity.mjs",
  "util/owlapi-reference/run-comparison-job.ps1",
  "util/owlapi-reference/run-comparison-js.mjs",
  "util/owlapi-reference/run-import-closure-contract.mjs",
  "util/owlapi-reference/run-java-observation.mjs",
  "util/owlapi-reference/run-ontology-parsing-contract.mjs",
  "util/owlapi-reference/run-profile-contract.mjs",
  "util/owlapi-reference/run-writer-configuration-contract.mjs",
  "util/owlapi-reference/validate-released-oracle.mjs",
  "util/performance.mjs",
  "util/performance/append-recovery.mjs",
  "util/performance/batch-baseline.mjs",
  "util/performance/batch-java.mjs",
  "util/performance/batch-launch.mjs",
  "util/performance/batch-links.mjs",
  "util/performance/batch-memory.mjs",
  "util/performance/batch-plan.mjs",
  "util/performance/batch-progress.mjs",
  "util/performance/batch-reader.mjs",
  "util/performance/batch-suite.mjs",
  "util/performance/batch-witness.mjs",
  "util/performance/batch-worker.mjs",
  "util/performance/binding-probe.mjs",
  "util/performance/block-host.mjs",
  "util/performance/block-observation.mjs",
  "util/performance/block-owner.mjs",
  "util/performance/block-packed.mjs",
  "util/performance/block-plan.mjs",
  "util/performance/block-reader.mjs",
  "util/performance/block-receipts.mjs",
  "util/performance/block-subjects.mjs",
  "util/performance/calculations.mjs",
  "util/performance/campaign-cli.mjs",
  "util/performance/campaign-plan.mjs",
  "util/performance/cli.mjs",
  "util/performance/comparison.mjs",
  "util/performance/consumer-entry.mjs",
  "util/performance/dependency-pins.mjs",
  "util/performance/edition.mjs",
  "util/performance/failure-outcome.mjs",
  "util/performance/import-evidence.mjs",
  "util/performance/in-memory-load.mjs",
  "util/performance/input-identity.mjs",
  "util/performance/isolated-observation.mjs",
  "util/performance/isolated-trial.mjs",
  "util/performance/load-observation.mjs",
  "util/performance/measurement-host.mjs",
  "util/performance/model-outcome.mjs",
  "util/performance/native-load.mjs",
  "util/performance/native-trial.mjs",
  "util/performance/network-clients.mjs",
  "util/performance/pairing.mjs",
  "util/performance/parser-contract.mjs",
  "util/performance/parser-plan.mjs",
  "util/performance/parser-worker.mjs",
  "util/performance/pilot-analysis.mjs",
  "util/performance/pilot-protocol.mjs",
  "util/performance/pilot-treatment.mjs",
  "util/performance/plan.mjs",
  "util/performance/preserve-confirmation.mjs",
  "util/performance/preserve-observation.mjs",
  "util/performance/preserve-reader.mjs",
  "util/performance/preserve-trials.mjs",
  "util/performance/preserve-worker.mjs",
  "util/performance/process-qos.mjs",
  "util/performance/profile-application.mjs",
  "util/performance/profile-observation.mjs",
  "util/performance/profile-owner.mjs",
  "util/performance/profile-reader.mjs",
  "util/performance/profile-selection.mjs",
  "util/performance/profile-trial.mjs",
  "util/performance/projection.mjs",
  "util/performance/publication-history.mjs",
  "util/performance/publication.mjs",
  "util/performance/qualification/archive.mjs",
  "util/performance/qualification/disposition.mjs",
  "util/performance/records.mjs",
  "util/performance/resolution-probe.mjs",
  "util/performance/resolution.mjs",
  "util/performance/runner.mjs",
  "util/performance/runtime-index.mjs",
  "util/performance/runtime-resolution.mjs",
  "util/performance/structural-outcome.mjs",
  "util/performance/subject.mjs",
  "util/performance/verify-inputs.mjs",
  "util/performance/windows-pilot.mjs",
  "util/performance/worker-environment.mjs",
  "util/performance/worker-guards.mjs",
  "util/performance/worker-readings.mjs",
  "util/performance/worker.mjs",
  "util/third-party-evidence/archive-evidence.mjs",
  "util/third-party-evidence/digests.mjs",
  "util/third-party-evidence/format.mjs",
  "util/third-party-evidence/lock-graph.mjs",
  "util/verify-benchmark-api-semantics.mjs",
  "util/verify-benchmark-io-semantics.mjs",
  "util/verify-owlapi-rdfxml-corpus.mjs",
];

export const measuredOwner = "util/owlapi-reference/comparison-evidence.mjs";

export function harnessPaths(source) {
  const declarations = source.match(/\bconst\s+measuredInputs\b/gu);
  const match =
    /^const\s+measuredInputs\s*=\s*(\[(?:\s*"[a-zA-Z0-9._/-]+"\s*,?)*\s*\]);/mu.exec(
      source,
    );
  if (!match || declarations?.length !== 1)
    throw Error("Missing or ambiguous measured input roster");
  const paths = JSON.parse(match[1].replace(/,\s*\]$/u, "]"));
  if (
    !paths.includes(measuredOwner) ||
    paths.some(
      (path, i) =>
        (i > 0 && paths[i - 1] >= path) ||
        path.split("/").some((part) => !part || part === "." || part === ".."),
    )
  )
    throw Error("Invalid measured input roster");
  return paths;
}

/** Re-read the loaded declaration and all inputs again after a host lock wait. */
export async function currentHarnessIdentity() {
  const root = new URL("../../", import.meta.url);
  const read = (path) => readFile(new URL(path, root));
  const source = await read(measuredOwner);
  const paths = harnessPaths(source.toString("utf8"));
  if (comparisonIdentity(measuredInputs) !== comparisonIdentity(paths))
    throw Error("Performance harness changed: measured input roster");
  const files = [];
  for (const path of paths)
    files.push([
      path,
      sha256(path === measuredOwner ? source : await read(path)),
    ]);
  return comparisonIdentity(files);
}

/** Hold an OS-backed SQLite write lock without storing any rows. Process exit releases the lock. */
export async function acquireComparisonLock(path, waitMs = 0) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path, { timeout: 0 }),
    deadline = performance.now() + waitMs;
  try {
    for (;;) {
      try {
        db.exec("BEGIN IMMEDIATE");
        return () => db.close();
      } catch (error) {
        if (error.errcode !== 5 && error.errcode !== 6) throw error;
        if (performance.now() >= deadline)
          throw Error("Another comparison operation owns the lock at " + path, {
            cause: error,
          });
        await delay(100);
      }
    }
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Match the full logical import mapping reported by each worker. */
export function comparisonImportRequests(imports, js, native) {
  const asMapping = (entries) =>
    Object.fromEntries(
      entries.map(({ ontologyIRI, documentIRI }) => [ontologyIRI, documentIRI]),
    );
  const expected = comparisonIdentity(asMapping(imports));
  return {
    javascript:
      Array.isArray(js.importRequests) &&
      js.importRequests.length === imports.length &&
      comparisonIdentity(asMapping(js.importRequests)) === expected,
    java: comparisonIdentity(native.importRequests ?? {}) === expected,
  };
}

export function matchesOntologyClosure(actual, expected) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    comparisonIdentity(actual.map(comparisonIdentity).sort()) ===
      comparisonIdentity(expected.map(comparisonIdentity).sort())
  );
}

// Aliases are alternatives. A cycle can resolve back to the loaded root
// without asking either mapper for it.
export function mappedLoadDocuments({ input, imports }) {
  return new Set([input.documentIRI, ...imports.map((pin) => pin.documentIRI)]);
}

function coversMappings(definition, requests) {
  const aliases = new Map(
    definition.imports.map(({ ontologyIRI, documentIRI }) => [
      ontologyIRI,
      documentIRI,
    ]),
  );
  const required = mappedLoadDocuments(definition);
  required.delete(definition.input.documentIRI);
  for (const [alias, document] of requests) {
    if (!document || aliases.get(alias) !== document) return false;
    required.delete(document);
  }
  return required.size === 0;
}

/** Mapper calls and membership in the resulting ontology are separate observations. */
export function matchesComparisonImportClosure(definition, js, native) {
  const { imports, requiredImportClosure } = definition;
  if (definition.compareMappedModels && definition.importPolicy === "mapped") {
    const root = requiredImportClosure[0];
    if (
      !Array.isArray(js.importRequests) ||
      !coversMappings(
        definition,
        js.importRequests.map(({ ontologyIRI, documentIRI }) => [
          ontologyIRI,
          documentIRI,
        ]),
      ) ||
      !coversMappings(
        definition,
        Object.entries(native.importRequests ?? {}),
      ) ||
      ![js.load, native.javaLoad?.ontology].every(
        (load) =>
          load?.identity &&
          comparisonIdentity(load.identity) === comparisonIdentity(root),
      )
    )
      return false;
  } else {
    const requests = comparisonImportRequests(imports, js, native);
    if (!requests.javascript || !requests.java) return false;
  }
  return (
    matchesOntologyClosure(js.load?.closure, requiredImportClosure) &&
    matchesOntologyClosure(
      native.javaLoad?.ontology?.closure,
      requiredImportClosure,
    )
  );
}

const diagnosticFields = [
  "reason",
  "iri",
  "resource",
  "limit",
  "observed",
  "termType",
  "graph",
  "subject",
  "predicate",
  "object",
  "line",
  "column",
];

function observedFailure(error) {
  const boundedText = (value) =>
    value.length <= 4096
      ? value
      : {
          prefix: value.slice(0, 4096),
          byteLength: Buffer.byteLength(value),
          sha256: sha256(value),
        };
  const message = String(error?.message ?? error);
  return {
    category: error?.code ?? error?.name ?? "Error",
    message: message.slice(0, 4096),
    ...(message.length > 4096 ? { messageSha256: sha256(message) } : {}),
    details: Object.fromEntries(
      diagnosticFields.flatMap((name) => {
        const value = error?.[name];
        if (typeof value === "string") return [[name, boundedText(value)]];
        return Number.isFinite(value) || typeof value === "boolean"
          ? [[name, value]]
          : [];
      }),
    ),
  };
}

/** Retain the typed error and the source of a wrapped stage failure. */
export function comparisonStageFailure(phase, error) {
  const causes = [];
  const visited = new Set([error]);
  let cause = error?.cause ?? undefined;
  while (cause !== undefined && causes.length < 8 && !visited.has(cause)) {
    visited.add(cause);
    causes.push(observedFailure(cause));
    cause = cause.cause ?? undefined;
  }
  return {
    status: "failed",
    phase,
    ...observedFailure(error),
    ...(error instanceof AggregateError && error.code === "UNPARSABLE_ONTOLOGY"
      ? { parserFailures: error.errors.map(observedFailure) }
      : {}),
    ...(causes.length ? { causes } : {}),
    ...(cause !== undefined ? { causesTruncated: true } : {}),
  };
}

/** Require a completed model and one native comparison for each loaded document. */
export function exactComparedDocuments(models, comparisons) {
  if (
    !Array.isArray(models) ||
    !Array.isArray(comparisons) ||
    models.length === 0 ||
    models.length !== comparisons.length ||
    models.some(
      ({ documentIRI, status, artifact }) =>
        typeof documentIRI !== "string" ||
        !documentIRI ||
        status !== "completed" ||
        !/^[0-9a-f]{64}$/u.test(artifact?.sha256),
    )
  ) {
    return false;
  }
  const identifiers = models.map(({ documentIRI }) => documentIRI).sort();
  const compared = comparisons.map(({ documentIRI }) => documentIRI).sort();
  return (
    new Set(identifiers).size === identifiers.length &&
    comparisonIdentity(identifiers) === comparisonIdentity(compared)
  );
}

/** A writer observation includes its reload disposition or the phase that failed. */
export function recordedNativeRdfXmlRoundTrip(stages) {
  const { write, reload, comparison } = stages ?? {};
  const failedAt = (stage, phase) =>
    stage?.status === "failed" &&
    stage.phase === phase &&
    typeof stage.category === "string";
  if (failedAt(write, "rdfxml-write"))
    return reload === undefined && comparison === undefined;
  if (write?.status !== "completed" || !write.artifact) return false;
  if (failedAt(reload, "rdfxml-reload")) return comparison === undefined;
  return (
    reload?.status === "completed" &&
    ["match", "mismatch"].includes(comparison?.status)
  );
}

const strictRetryCategories = Object.freeze([
  "OWL_SYNTAX_ERROR",
  "UNSUPPORTED_CONSTRUCT",
  "RESOURCE_LIMIT_EXCEEDED",
]);

export function isRetryableStrictRefusal(refusal) {
  return (
    strictRetryCategories.includes(refusal?.category) ||
    (refusal?.category === "UNPARSABLE_ONTOLOGY" &&
      Array.isArray(refusal.parserFailures) &&
      refusal.parserFailures.length > 0 &&
      refusal.parserFailures.every((error) =>
        strictRetryCategories.includes(error?.category),
      ))
  );
}

/** Publish one complete result without replacing an earlier observation. */
export const publishComparisonFile = (directory, name, bytes) =>
  publishComparisonChunks(directory, name, [bytes]);

export async function publishComparisonChunks(directory, name, chunks) {
  if (basename(name) !== name || name === "." || name === "..") {
    throw new Error("Comparison artifact requires a single filename");
  }
  const path = join(directory, name);
  const pending = join(directory, `.${name}.${randomUUID()}.pending`);
  const handle = await open(pending, "wx");
  const digest = createHash("sha256");
  let byteLength = 0;
  try {
    try {
      for await (const bytes of chunks) {
        await handle.writeFile(bytes);
        digest.update(bytes);
        byteLength += Buffer.byteLength(bytes);
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    await link(pending, path);
  } finally {
    await rm(pending, { force: true });
  }
  return { name, sha256: digest.digest("hex"), byteLength };
}

export const publishComparisonJson = (directory, name, value) =>
  publishComparisonFile(directory, name, `${canonicalJson(value)}\n`);

/** Read a completed worker artifact under the consumer's own byte limit. */
export async function readCompletedComparisonFile({
  caseId,
  executionId,
  stage,
  resultPath,
  stdout,
  maxResultBytes,
}) {
  let header;
  try {
    header = JSON.parse(stdout.trim());
  } catch (cause) {
    throw new Error("Native comparison did not emit a completion header", {
      cause,
    });
  }
  if (
    header?.schemaVersion !== 1 ||
    !/^[0-9a-f]{64}$/u.test(executionId) ||
    header.caseId !== caseId ||
    header.executionId !== executionId ||
    header.stage !== stage ||
    !Number.isSafeInteger(header.byteLength) ||
    header.byteLength < 1 ||
    !/^[0-9a-f]{64}$/u.test(header.sha256)
  ) {
    throw new Error(
      "Native comparison completion header has the wrong identity",
    );
  }
  if (header.byteLength > maxResultBytes) {
    throw new Error(
      "Native comparison result exceeds the configured byte limit",
    );
  }
  const observation = await stat(resultPath);
  if (!observation.isFile() || observation.size !== header.byteLength) {
    throw new Error("Native comparison result length differs from its header");
  }
  const bytes = await readFile(resultPath);
  if (bytes.length !== header.byteLength || sha256(bytes) !== header.sha256) {
    throw new Error("Native comparison result digest differs from its header");
  }
  const result = JSON.parse(bytes.toString("utf8"));
  if (
    result.schemaVersion !== 1 ||
    result.caseId !== caseId ||
    result.executionId !== executionId
  ) {
    throw new Error(
      "Comparison artifact belongs to a different case or execution",
    );
  }
  return { result, bytes };
}

/** A native result requires both producer completion and admission of its bytes. */
export async function readNativeComparisonResult({ exitCode, ...file }) {
  const { result, bytes } = await readCompletedComparisonFile({
    ...file,
    stage: "native-comparison",
  });
  const verdict = result.structure?.status;
  if (
    !["match", "mismatch", "inconclusive", "blocked", "not-requested"].includes(
      verdict,
    ) ||
    (exitCode !== 0 && exitCode !== 1) ||
    (exitCode === 0) !==
      (verdict === "match" ||
        (verdict === "not-requested" &&
          result.javaLoad?.status === "completed"))
  ) {
    throw new Error(
      "Native comparison result contradicts the completed invocation",
    );
  }
  return { result, bytes };
}
